// signature_db.cpp — validating loader for signatures.bin v1.
//
// Order of checks: cheap header checks first, then "do the sizes add up?"
// (before any allocation), then the integrity seal, then the body.
#include "xq/signature_db.h"

#include <algorithm>
#include <cstring>

#include "xq/sha256.h"

namespace xq {
namespace {

using namespace dbformat;

std::uint16_t read_u16(const std::uint8_t* p) noexcept {
    return static_cast<std::uint16_t>(p[0] | (p[1] << 8));
}

std::uint32_t read_u32(const std::uint8_t* p) noexcept {
    return std::uint32_t{p[0]} | (std::uint32_t{p[1]} << 8) | (std::uint32_t{p[2]} << 16) |
           (std::uint32_t{p[3]} << 24);
}

std::uint64_t read_u64(const std::uint8_t* p) noexcept {
    std::uint64_t value = 0;
    for (std::size_t i = 8; i-- > 0;) {
        value = (value << 8) | p[i];
    }
    return value;
}

// Source: 1..32 printable ASCII characters, then only NUL bytes.
bool parse_source(const std::uint8_t* field, std::string& out) {
    std::size_t length = 0;
    while (length < kSourceSize && field[length] != 0) {
        if (field[length] < 0x20 || field[length] > 0x7E) return false;
        ++length;
    }
    if (length == 0) return false;
    for (std::size_t i = length; i < kSourceSize; ++i) {
        if (field[i] != 0) return false;
    }
    out.assign(reinterpret_cast<const char*>(field), length);
    return true;
}

// Characters a family name must never contain. They are invisible or change
// how the surrounding text is displayed; rendering with textContent stops
// HTML injection, but not text spoofing such as a right-to-left override
// making "exe.txt" look like "txt.exe".
bool is_unsafe_code_point(std::uint32_t cp) noexcept {
    return cp < 0x20 || cp == 0x7F ||        // C0 controls, DEL
           (cp >= 0x80 && cp <= 0x9F) ||     // C1 controls
           (cp >= 0x200B && cp <= 0x200F) || // zero-width chars, LRM/RLM
           (cp >= 0x202A && cp <= 0x202E) || // bidi embeddings/overrides
           (cp >= 0x2066 && cp <= 0x2069) || // bidi isolates
           cp == 0xFEFF;                     // byte order mark / zero-width no-break space
}

// Strict UTF-8: no overlong forms, no surrogates, nothing above U+10FFFF, no
// truncated sequences, no unsafe characters.
bool is_safe_utf8(const std::uint8_t* s, std::size_t length) noexcept {
    std::size_t i = 0;
    while (i < length) {
        const std::uint8_t lead = s[i];
        std::uint32_t cp = 0;
        std::size_t extra = 0;
        std::uint32_t minimum = 0;
        if (lead < 0x80) {
            cp = lead;
        } else if ((lead & 0xE0) == 0xC0) {
            cp = std::uint32_t{lead} & 0x1Fu;
            extra = 1;
            minimum = 0x80;
        } else if ((lead & 0xF0) == 0xE0) {
            cp = std::uint32_t{lead} & 0x0Fu;
            extra = 2;
            minimum = 0x800;
        } else if ((lead & 0xF8) == 0xF0) {
            cp = std::uint32_t{lead} & 0x07u;
            extra = 3;
            minimum = 0x10000;
        } else {
            return false;  // continuation byte or 0xF8..0xFF where a character must start
        }
        if (extra >= length - i) return false;  // sequence cut off by the end of the name
        for (std::size_t k = 1; k <= extra; ++k) {
            const std::uint8_t next = s[i + k];
            if ((next & 0xC0) != 0x80) return false;
            cp = (cp << 6) | (std::uint32_t{next} & 0x3Fu);
        }
        if (cp < minimum) return false;                  // overlong encoding
        if (cp > 0x10FFFF) return false;                 // beyond Unicode
        if (cp >= 0xD800 && cp <= 0xDFFF) return false;  // UTF-16 surrogates
        if (is_unsafe_code_point(cp)) return false;
        i += extra + 1;
    }
    return true;
}

}  // namespace

const char* to_string(DbError error) noexcept {
    switch (error) {
        case DbError::Ok: return "ok";
        case DbError::TooSmall: return "too_small";
        case DbError::BadMagic: return "bad_magic";
        case DbError::UnsupportedVersion: return "unsupported_version";
        case DbError::UnknownFlags: return "unknown_flags";
        case DbError::BadSource: return "bad_source";
        case DbError::TooManyEntries: return "too_many_entries";
        case DbError::TooManyFamilies: return "too_many_families";
        case DbError::SizeMismatch: return "size_mismatch";
        case DbError::IntegrityMismatch: return "integrity_mismatch";
        case DbError::NotSorted: return "not_sorted";
        case DbError::BadRecord: return "bad_record";
        case DbError::BadStringTable: return "bad_string_table";
        case DbError::BadFamilyName: return "bad_family_name";
        case DbError::Internal: return "internal";
    }
    return "internal";
}

Digest compute_integrity(const std::uint8_t* data, std::size_t size) noexcept {
    Sha256 hasher;
    hasher.update(data, kOffIntegrity);
    hasher.update(data + kHeaderSize, size - kHeaderSize);
    return hasher.final();
}

DbLoadResult SignatureDb::load(const std::uint8_t* data, std::size_t size, LoadOptions options) {
    DbLoadResult result;
    SignatureDb db;
    result.error = db.parse(data, size, options);
    if (result.error == DbError::Ok) {
        result.db = std::move(db);
    }
    return result;
}

DbError SignatureDb::parse(const std::uint8_t* data, std::size_t size, LoadOptions options) {
    // --- 1. Header -----------------------------------------------------------
    if (data == nullptr || size < kHeaderSize) return DbError::TooSmall;
    if (!std::equal(kMagic.begin(), kMagic.end(), data + kOffMagic)) return DbError::BadMagic;

    info_.format_version = read_u16(data + kOffVersion);
    if (info_.format_version != kVersion) return DbError::UnsupportedVersion;

    info_.flags = read_u16(data + kOffFlags);
    if ((info_.flags & ~kKnownFlags) != 0) return DbError::UnknownFlags;

    if (!parse_source(data + kOffSource, info_.source)) return DbError::BadSource;

    info_.entry_count = read_u32(data + kOffEntryCount);
    info_.family_count = read_u32(data + kOffFamilyCount);
    const std::uint32_t strings_size = read_u32(data + kOffStringsSize);
    info_.generated_at = read_u64(data + kOffGeneratedAt);
    std::copy(data + kOffIntegrity, data + kOffIntegrity + kDigestSize, info_.integrity.bytes.begin());

    if (info_.entry_count > kMaxEntries) return DbError::TooManyEntries;
    if (info_.family_count > kMaxFamilies) return DbError::TooManyFamilies;

    // --- 2. Do the sizes add up? Computed in 64 bits: with n < 2^32 nothing
    // here can overflow, even on wasm32 where std::size_t is 32 bits.
    const std::uint64_t n = info_.entry_count;
    const std::uint64_t f = info_.family_count;
    if (strings_size > f * kMaxFamilyNameBytes) return DbError::BadStringTable;

    const std::uint64_t records_at = kHeaderSize + n * kDigestSize;
    const std::uint64_t offsets_at = records_at + n * kRecordSize;
    const std::uint64_t strings_at = offsets_at + (f + 1) * 4;
    const std::uint64_t expected_size = strings_at + strings_size;
    if (expected_size != static_cast<std::uint64_t>(size)) return DbError::SizeMismatch;

    // From here on every section lies inside [data, data + size), and all
    // offsets fit in std::size_t because they are <= size.
    const std::uint8_t* digests = data + kHeaderSize;
    const std::uint8_t* records = data + static_cast<std::size_t>(records_at);
    const std::uint8_t* offsets = data + static_cast<std::size_t>(offsets_at);
    const std::uint8_t* strings = data + static_cast<std::size_t>(strings_at);
    const auto entries = static_cast<std::size_t>(n);
    const auto families = static_cast<std::size_t>(f);

    // --- 3. Integrity seal -----------------------------------------------------
    if (compute_integrity(data, size) != info_.integrity) return DbError::IntegrityMismatch;

    // --- 4. Body ---------------------------------------------------------------
    // Strictly increasing digests: sorted, and no key appears twice.
    for (std::size_t i = 1; i < entries; ++i) {
        if (std::memcmp(digests + (i - 1) * kDigestSize, digests + i * kDigestSize, kDigestSize) >= 0) {
            return DbError::NotSorted;
        }
    }

    for (std::size_t i = 0; i < entries; ++i) {
        const std::uint16_t family_id = read_u16(records + i * kRecordSize);
        if (family_id != kUnknownFamily && family_id >= families) return DbError::BadRecord;
    }

    if (read_u32(offsets) != 0) return DbError::BadStringTable;
    if (read_u32(offsets + families * 4) != strings_size) return DbError::BadStringTable;
    families_.clear();
    families_.reserve(families);
    for (std::size_t k = 0; k < families; ++k) {
        const std::uint32_t begin = read_u32(offsets + k * 4);
        const std::uint32_t end = read_u32(offsets + (k + 1) * 4);
        if (end < begin || end > strings_size) return DbError::BadStringTable;
        const std::uint32_t length = end - begin;
        if (length == 0 || length > kMaxFamilyNameBytes) return DbError::BadFamilyName;
        if (!is_safe_utf8(strings + begin, length)) return DbError::BadFamilyName;
        families_.emplace_back(reinterpret_cast<const char*>(strings + begin), length);
    }

    // --- 5. Build the table. Entry i of the table is row i of the file. --------
    table_ = SignatureTable();
    table_.reserve(entries, options.presize_table);
    for (std::size_t i = 0; i < entries; ++i) {
        Digest key;
        std::memcpy(key.bytes.data(), digests + i * kDigestSize, kDigestSize);
        const Record record{read_u16(records + i * kRecordSize), read_u16(records + i * kRecordSize + 2)};
        if (table_.insert(key, record) != InsertResult::Inserted) {
            return DbError::Internal;  // impossible after the strictly-increasing check
        }
    }
    return DbError::Ok;
}

std::string_view SignatureDb::family_name(std::uint16_t family_id) const noexcept {
    if (family_id >= families_.size()) {
        return {};
    }
    return families_[family_id];
}

Match SignatureDb::lookup(const Digest& key) const noexcept {
    Match match;
    const Record* record = table_.find(key);
    if (record == nullptr) {
        return match;
    }
    match.found = true;
    match.family_id = record->family_id;
    match.family = family_name(record->family_id);
    match.first_seen_day = record->first_seen_day;
    return match;
}

}  // namespace xq
