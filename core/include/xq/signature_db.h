// signature_db.h — loads and validates signatures.bin (format v1, see
// docs/db-format.md) into a SignatureTable.
//
// The file arrives over the network and is treated as untrusted input:
//   * every count, offset and string is checked before it is used;
//   * sizes are checked BEFORE anything is allocated, so a header that claims
//     four billion entries cannot make us allocate 128 GB;
//   * any problem returns an error code — never a crash, never a partially
//     loaded database.
#ifndef XQ_SIGNATURE_DB_H
#define XQ_SIGNATURE_DB_H

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "xq/digest.h"
#include "xq/signature_table.h"

namespace xq {

// On-disk layout, all integers little-endian. Shared with the test writer;
// tools/db (Python) implements the same layout independently.
namespace dbformat {
inline constexpr std::array<std::uint8_t, 8> kMagic = {'X', 'Q', 'S', 'I', 'G', 'D', 'B', '\0'};
inline constexpr std::uint16_t kVersion = 1;
inline constexpr std::uint16_t kFlagSample = 0x0001;  // synthetic test data, not real malware
inline constexpr std::uint16_t kKnownFlags = kFlagSample;

inline constexpr std::size_t kOffMagic = 0;         // 8 bytes
inline constexpr std::size_t kOffVersion = 8;       // u16
inline constexpr std::size_t kOffFlags = 10;        // u16
inline constexpr std::size_t kOffEntryCount = 12;   // u32  n
inline constexpr std::size_t kOffFamilyCount = 16;  // u32  f
inline constexpr std::size_t kOffStringsSize = 20;  // u32  s
inline constexpr std::size_t kOffGeneratedAt = 24;  // u64  Unix seconds, UTC
inline constexpr std::size_t kOffSource = 32;       // 32 bytes ASCII, NUL-padded
inline constexpr std::size_t kOffIntegrity = 64;    // 32 bytes SHA-256
inline constexpr std::size_t kHeaderSize = 96;

inline constexpr std::size_t kSourceSize = 32;
inline constexpr std::size_t kRecordSize = 4;              // u16 family_id, u16 first_seen_day
inline constexpr std::size_t kMaxFamilyNameBytes = 64;
inline constexpr std::uint32_t kMaxFamilies = 0xFFFF;      // ids 0..0xFFFE; 0xFFFF = unknown
inline constexpr std::uint32_t kMaxEntries = 0xFFFFFFFEu;  // fits SignatureTable indices
}  // namespace dbformat

enum class DbError {
    Ok,
    TooSmall,            // shorter than the header
    BadMagic,            // not a signature database
    UnsupportedVersion,  // a newer (or unknown) format version
    UnknownFlags,
    BadSource,           // source field is not printable ASCII + NUL padding
    TooManyEntries,
    TooManyFamilies,
    SizeMismatch,        // the header's counts do not add up to the file size
    IntegrityMismatch,   // the SHA-256 seal does not match: corrupted or tampered
    NotSorted,           // digests not strictly increasing (also catches duplicates)
    BadRecord,           // family id out of range
    BadStringTable,      // offsets out of range or not increasing
    BadFamilyName,       // empty, too long, invalid UTF-8 or unsafe characters
    Internal,
};

// Stable English identifier, e.g. "integrity_mismatch". The UI translates it.
const char* to_string(DbError error) noexcept;

// SHA-256 over header bytes [0, 64) followed by the body [96, size): it covers
// every byte of the file except the integrity field itself.
// Precondition: size >= dbformat::kHeaderSize.
Digest compute_integrity(const std::uint8_t* data, std::size_t size) noexcept;

struct DbInfo {
    std::uint16_t format_version = 0;
    std::uint16_t flags = 0;
    std::uint32_t entry_count = 0;
    std::uint32_t family_count = 0;
    std::uint64_t generated_at = 0;  // Unix seconds, UTC
    std::string source;
    Digest integrity;

    bool is_sample() const noexcept { return (flags & dbformat::kFlagSample) != 0; }
};

struct LoadOptions {
    // true: size the bucket array for all entries up front (no rehash).
    // false: start with 11 buckets and let the table grow by itself, which
    // shows automatic rehashing at work. Entry storage is allocated once
    // either way, because the entry count is known from the header.
    bool presize_table = true;
};

struct Match {
    bool found = false;
    std::uint16_t family_id = kUnknownFamily;
    std::string_view family;  // empty when unknown; valid while the SignatureDb lives
    std::uint16_t first_seen_day = kUnknownDay;
};

struct DbLoadResult;

class SignatureDb {
public:
    // Copies what it needs: `data` can be freed as soon as load() returns.
    static DbLoadResult load(const std::uint8_t* data, std::size_t size, LoadOptions options = {});

    const DbInfo& info() const noexcept { return info_; }
    const SignatureTable& table() const noexcept { return table_; }
    std::size_t family_count() const noexcept { return families_.size(); }
    std::string_view family_name(std::uint16_t family_id) const noexcept;

    Match lookup(const Digest& key) const noexcept;

private:
    SignatureDb() = default;
    DbError parse(const std::uint8_t* data, std::size_t size, LoadOptions options);

    DbInfo info_;
    SignatureTable table_;
    std::vector<std::string> families_;
};

struct DbLoadResult {
    DbError error = DbError::Ok;
    std::optional<SignatureDb> db;  // set only when error == DbError::Ok
};

}  // namespace xq

#endif  // XQ_SIGNATURE_DB_H
