// db_writer.cpp — see db_writer.h.
#include "support/db_writer.h"

#include <algorithm>
#include <cstring>
#include <map>

namespace xqtest {

using namespace xq::dbformat;

void put_u16(std::vector<std::uint8_t>& file, std::size_t offset, std::uint16_t value) {
    file.at(offset) = static_cast<std::uint8_t>(value);
    file.at(offset + 1) = static_cast<std::uint8_t>(value >> 8);
}

void put_u32(std::vector<std::uint8_t>& file, std::size_t offset, std::uint32_t value) {
    for (std::size_t i = 0; i < 4; ++i) {
        file.at(offset + i) = static_cast<std::uint8_t>(value >> (8 * i));
    }
}

std::uint32_t get_u32(const std::vector<std::uint8_t>& file, std::size_t offset) {
    std::uint32_t value = 0;
    for (std::size_t i = 4; i-- > 0;) {
        value = (value << 8) | file.at(offset + i);
    }
    return value;
}

namespace {

void put_u64(std::vector<std::uint8_t>& file, std::size_t offset, std::uint64_t value) {
    for (std::size_t i = 0; i < 8; ++i) {
        file.at(offset + i) = static_cast<std::uint8_t>(value >> (8 * i));
    }
}

}  // namespace

void reseal(std::vector<std::uint8_t>& file) {
    if (file.size() < kHeaderSize) return;
    const xq::Digest seal = xq::compute_integrity(file.data(), file.size());
    std::copy(seal.bytes.begin(), seal.bytes.end(), file.begin() + static_cast<std::ptrdiff_t>(kOffIntegrity));
}

std::vector<std::uint8_t> write_db(const DbSpec& spec) {
    std::vector<DbEntry> entries = spec.entries;
    std::stable_sort(entries.begin(), entries.end(),
                     [](const DbEntry& a, const DbEntry& b) { return a.digest < b.digest; });

    // Family names: unique, sorted byte-wise; id = position.
    std::map<std::string, std::uint16_t> family_ids;
    for (const DbEntry& e : entries) {
        if (!e.family.empty()) family_ids.emplace(e.family, 0);
    }
    std::vector<std::uint32_t> offsets{0};
    std::string blob;
    std::uint16_t next_id = 0;
    for (auto& [name, id] : family_ids) {
        id = next_id++;
        blob += name;
        offsets.push_back(static_cast<std::uint32_t>(blob.size()));
    }

    const std::size_t n = entries.size();
    const std::size_t f = family_ids.size();
    std::vector<std::uint8_t> file(kHeaderSize + n * (xq::kDigestSize + kRecordSize) + (f + 1) * 4 + blob.size(), 0);

    std::copy(kMagic.begin(), kMagic.end(), file.begin());
    put_u16(file, kOffVersion, kVersion);
    put_u16(file, kOffFlags, spec.flags);
    put_u32(file, kOffEntryCount, static_cast<std::uint32_t>(n));
    put_u32(file, kOffFamilyCount, static_cast<std::uint32_t>(f));
    put_u32(file, kOffStringsSize, static_cast<std::uint32_t>(blob.size()));
    put_u64(file, kOffGeneratedAt, spec.generated_at);
    std::memcpy(file.data() + kOffSource, spec.source.data(), std::min(spec.source.size(), kSourceSize));

    std::size_t at = kHeaderSize;
    for (const DbEntry& e : entries) {
        std::memcpy(file.data() + at, e.digest.bytes.data(), xq::kDigestSize);
        at += xq::kDigestSize;
    }
    for (const DbEntry& e : entries) {
        const std::uint16_t id = e.family.empty() ? xq::kUnknownFamily : family_ids.at(e.family);
        put_u16(file, at, id);
        put_u16(file, at + 2, e.first_seen_day);
        at += kRecordSize;
    }
    for (std::uint32_t offset : offsets) {
        put_u32(file, at, offset);
        at += 4;
    }
    std::memcpy(file.data() + at, blob.data(), blob.size());

    reseal(file);
    return file;
}

}  // namespace xqtest
