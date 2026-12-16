// signature_table.h — separate-chaining hash table keyed by SHA-256 digests.
//
// Grown from XeshJadval (chained buckets + statistics). What changed and why:
//
//   1. Keys are 32-byte binary digests, not strings.
//
//   2. No hash function. A SHA-256 digest is already uniformly distributed,
//      so its first 8 bytes ARE a good 64-bit hash: bucket = first8 % m.
//      (XeshJadval needed h = h*31 + c to mix the letters of a name.)
//
//   3. No `new` per entry. Entries live in parallel arrays and a chain links
//      them by 32-bit index instead of by pointer ("index pool"):
//
//          heads_[b] ──> entry i ──> next_[i] ──> entry j ──> next_[j] == kNoEntry
//
//      keys_[i], records_[i] and next_[i] all describe entry i. That is one
//      allocation per array instead of one per entry, no pointer per node,
//      nothing to delete by hand, and the compiler-generated copy/move are
//      correct ("rule of zero" — XeshJadval had to delete its copy
//      constructor because it owned raw pointers).
//
// Entries are never removed: the signature database is read-only.
#ifndef XQ_SIGNATURE_TABLE_H
#define XQ_SIGNATURE_TABLE_H

#include <cstddef>
#include <cstdint>
#include <vector>

#include "xq/digest.h"

namespace xq {

inline constexpr std::uint16_t kUnknownFamily = 0xFFFF;
inline constexpr std::uint16_t kUnknownDay = 0xFFFF;

// What the database says about one malicious hash (4 bytes).
struct Record {
    std::uint16_t family_id = kUnknownFamily;    // index into the family-name table
    std::uint16_t first_seen_day = kUnknownDay;  // days since 1970-01-01, UTC
};

// Health numbers, same meaning as XeshJadval's Statistika, plus rehashes and
// memory.
struct TableStats {
    std::size_t entries = 0;          // n
    std::size_t buckets = 0;          // m
    std::size_t empty_buckets = 0;    // for random keys expect about e^(-n/m) of m
    std::size_t longest_chain = 0;    // worst-case comparisons for one lookup
    double average_chain = 0.0;       // n / (non-empty buckets)
    double load_factor = 0.0;         // alpha = n / m, kept <= 1.0
    double average_probes = 0.0;      // comparisons to find an existing key, ~ 1 + alpha/2
    std::size_t rehash_count = 0;     // automatic growths caused by alpha > 1.0
    std::size_t memory_bytes = 0;     // capacity of all arrays
};

enum class InsertResult {
    Inserted,
    Duplicate,  // key already present; the stored record is left unchanged
    Full,       // all 32-bit entry indices are used
};

class SignatureTable {
public:
    static constexpr std::uint32_t kNoEntry = 0xFFFFFFFFu;  // the "nullptr" of indices
    static constexpr std::size_t kMaxEntries = kNoEntry;    // indices 0 .. kNoEntry-1
    static constexpr std::uint32_t kDefaultBuckets = 11;

    // `initial_buckets` is rounded up to a prime (at least 2).
    explicit SignatureTable(std::uint32_t initial_buckets = kDefaultBuckets);

    // Prepares for `expected_entries` entries. Always allocates the entry
    // arrays once (std::vector's growth by doubling would otherwise leave up
    // to ~2x unused capacity: 90 MB instead of 53 MB for 1.2M entries).
    // With presize_buckets the bucket count also becomes >= expected_entries,
    // so loading that many keys triggers no rehash; without it the buckets
    // grow by themselves. Not counted in rehash_count().
    void reserve(std::size_t expected_entries, bool presize_buckets = true);

    // Average O(1). Grows to the next prime >= 2m+1 when alpha exceeds 1.0.
    InsertResult insert(const Digest& key, Record record);

    // Entry index of `key`, or kNoEntry. Average O(1).
    std::uint32_t find_index(const Digest& key) const noexcept;
    // Record of `key`, or nullptr. Valid until the next insert().
    const Record* find(const Digest& key) const noexcept;
    bool contains(const Digest& key) const noexcept { return find_index(key) != kNoEntry; }

    // The first 8 bytes of the digest read as a big-endian number, i.e. the
    // first 16 hex characters. Big-endian so a person can follow it: the
    // number is exactly what the hex prefix spells.
    static std::uint64_t bucket_key(const Digest& key) noexcept;
    std::uint32_t bucket_of(const Digest& key) const noexcept;

    // Entry indices in `bucket`, in chain order (newest first). Empty for an
    // out-of-range bucket. For visualisation and tests.
    std::vector<std::uint32_t> chain(std::uint32_t bucket) const;

    std::size_t size() const noexcept { return keys_.size(); }
    std::uint32_t bucket_count() const noexcept { return static_cast<std::uint32_t>(heads_.size()); }
    std::size_t rehash_count() const noexcept { return rehash_count_; }
    const Digest& key_at(std::uint32_t index) const { return keys_.at(index); }
    const Record& record_at(std::uint32_t index) const { return records_.at(index); }

    // O(n + m): walks every chain.
    TableStats stats() const;

    // How many buckets hold a chain of length 0, 1, ..., slots-2; the last
    // slot counts every chain of length slots-1 or more. With random keys
    // this follows the Poisson distribution m * e^-alpha * alpha^k / k!
    // (the Database page shows both). O(n + m). Empty when slots == 0.
    std::vector<std::size_t> chain_histogram(std::size_t slots) const;

private:
    void grow();
    void rebuild(std::uint32_t new_bucket_count);

    std::vector<Digest> keys_;           // entry i: key
    std::vector<Record> records_;        // entry i: record
    std::vector<std::uint32_t> next_;    // entry i: next entry in the same chain
    std::vector<std::uint32_t> heads_;   // bucket b: first entry of its chain
    std::size_t rehash_count_ = 0;
};

}  // namespace xq

#endif  // XQ_SIGNATURE_TABLE_H
