// test_table.cpp — SignatureTable: correctness, growth, worst case, statistics.
#include <algorithm>
#include <cmath>
#include <set>
#include <type_traits>
#include <vector>

#include "check.h"
#include "support/rng.h"
#include "xq/primes.h"
#include "xq/signature_table.h"

using xq::Digest;
using xq::InsertResult;
using xq::Record;
using xq::SignatureTable;
using xqtest::SplitMix64;

namespace {

// A digest whose first 8 bytes (the bucket key) are `prefix` and whose last
// 8 bytes are `suffix`; the middle is zero.
Digest make_digest(std::uint64_t prefix, std::uint64_t suffix) {
    Digest d;
    for (std::size_t i = 0; i < 8; ++i) {
        d.bytes[i] = static_cast<std::uint8_t>(prefix >> (56 - 8 * i));
        d.bytes[24 + i] = static_cast<std::uint8_t>(suffix >> (56 - 8 * i));
    }
    return d;
}

Record rec(std::uint16_t family, std::uint16_t day) { return Record{family, day}; }

}  // namespace

XQ_TEST(primes) {
    CHECK(!xq::is_prime(0));
    CHECK(!xq::is_prime(1));
    CHECK(xq::is_prime(2));
    CHECK(xq::is_prime(3));
    CHECK(!xq::is_prime(4));
    CHECK(xq::is_prime(997));
    CHECK(!xq::is_prime(992));  // 31 * 32 — the trap from XeshJadval
    CHECK(!xq::is_prime(1000));
    CHECK(xq::is_prime(xq::kLargestPrime32));
    CHECK_EQ(xq::next_prime(0), 2u);
    CHECK_EQ(xq::next_prime(11), 11u);
    CHECK_EQ(xq::next_prime(24), 29u);
    CHECK_EQ(xq::next_prime(1000), 1009u);
    CHECK_EQ(xq::next_prime(xq::kLargestPrime32), xq::kLargestPrime32);
    CHECK_EQ(xq::next_prime(xq::kLargestPrime32 + 1), 0u);  // nothing fits
}

XQ_TEST(table_starts_empty) {
    SignatureTable table;
    CHECK_EQ(table.size(), 0u);
    CHECK_EQ(table.bucket_count(), 11u);
    CHECK(table.find(make_digest(1, 1)) == nullptr);
    const xq::TableStats s = table.stats();
    CHECK_EQ(s.entries, 0u);
    CHECK_EQ(s.buckets, 11u);
    CHECK_EQ(s.empty_buckets, 11u);
    CHECK_EQ(s.longest_chain, 0u);
    CHECK_EQ(s.load_factor, 0.0);
    CHECK_EQ(s.average_probes, 0.0);
    CHECK_EQ(s.rehash_count, 0u);
}

XQ_TEST(table_insert_and_find) {
    SignatureTable table;
    const Digest a = make_digest(1, 10);
    const Digest b = make_digest(2, 20);
    const Digest c = make_digest(3, 30);
    const InsertResult ra = table.insert(a, rec(0, 100));
    const InsertResult rb = table.insert(b, rec(1, 200));
    const InsertResult rc = table.insert(c, rec(xq::kUnknownFamily, xq::kUnknownDay));
    CHECK_EQ(ra, InsertResult::Inserted);
    CHECK_EQ(rb, InsertResult::Inserted);
    CHECK_EQ(rc, InsertResult::Inserted);
    CHECK_EQ(table.size(), 3u);

    const Record* found = table.find(b);
    REQUIRE(found != nullptr);
    CHECK_EQ(found->family_id, 1u);
    CHECK_EQ(found->first_seen_day, 200u);
    CHECK_EQ(table.find_index(a), 0u);  // entry index = insertion order
    CHECK_EQ(table.find_index(c), 2u);
    CHECK(table.find(make_digest(4, 40)) == nullptr);
    CHECK(!table.contains(make_digest(1, 11)));  // same bucket key as `a`, different digest
}

XQ_TEST(table_duplicate_keeps_first_record) {
    SignatureTable table;
    const Digest key = make_digest(7, 7);
    const InsertResult first = table.insert(key, rec(1, 1));
    const InsertResult second = table.insert(key, rec(2, 2));
    CHECK_EQ(first, InsertResult::Inserted);
    CHECK_EQ(second, InsertResult::Duplicate);
    CHECK_EQ(table.size(), 1u);
    const Record* found = table.find(key);
    REQUIRE(found != nullptr);
    CHECK_EQ(found->family_id, 1u);
}

// bucket_key = first 8 bytes, big-endian = the number spelled by the first
// 16 hex characters.
XQ_TEST(bucket_key_is_first_8_bytes_big_endian) {
    Digest d;
    for (std::size_t i = 0; i < d.bytes.size(); ++i) d.bytes[i] = static_cast<std::uint8_t>(i + 1);
    CHECK_EQ(SignatureTable::bucket_key(d), 0x0102030405060708ull);

    Digest tail_changed = d;
    tail_changed.bytes[31] ^= 0xFF;  // bytes after the first 8 do not affect the bucket
    CHECK_EQ(SignatureTable::bucket_key(tail_changed), SignatureTable::bucket_key(d));

    SignatureTable table(997);
    CHECK_EQ(table.bucket_of(d), static_cast<std::uint32_t>(0x0102030405060708ull % 997));
}

XQ_TEST(table_grows_when_load_factor_exceeds_one) {
    SignatureTable table;  // 11 buckets
    SplitMix64 rng(1);
    std::vector<Digest> keys;
    for (int i = 0; i < 11; ++i) {
        keys.push_back(rng.digest());
        table.insert(keys.back(), rec(0, 0));
    }
    CHECK_EQ(table.rehash_count(), 0u);  // alpha = 11/11 = 1.0 is not > 1.0
    CHECK_EQ(table.bucket_count(), 11u);

    keys.push_back(rng.digest());
    table.insert(keys.back(), rec(0, 0));  // alpha = 12/11 > 1.0
    CHECK_EQ(table.rehash_count(), 1u);
    CHECK_EQ(table.bucket_count(), 23u);  // next prime >= 2*11 + 1

    // Grow to 20,000 and check the invariants along the way.
    std::uint32_t expected_buckets = 23;
    std::size_t expected_rehashes = 1;
    while (keys.size() < 20000) {
        keys.push_back(rng.digest());
        table.insert(keys.back(), rec(0, 0));
        if (keys.size() > expected_buckets) {
            expected_buckets = xq::next_prime(2 * expected_buckets + 1);
            ++expected_rehashes;
        }
        if (keys.size() % 1000 == 0) CHECK(table.stats().load_factor <= 1.0);
    }
    CHECK_EQ(table.bucket_count(), expected_buckets);
    CHECK_EQ(table.rehash_count(), expected_rehashes);
    CHECK(xq::is_prime(table.bucket_count()));
    CHECK(table.stats().load_factor <= 1.0);
    // Every key is still found after all those rehashes, at its original index.
    for (std::size_t i = 0; i < keys.size(); ++i) {
        CHECK_EQ(table.find_index(keys[i]), static_cast<std::uint32_t>(i));
    }
}

XQ_TEST(table_reserve_avoids_rehash) {
    SignatureTable table;
    table.reserve(1000);
    CHECK_EQ(table.bucket_count(), 1009u);
    SplitMix64 rng(2);
    for (int i = 0; i < 1000; ++i) table.insert(rng.digest(), rec(0, 0));
    CHECK_EQ(table.size(), 1000u);
    CHECK_EQ(table.rehash_count(), 0u);
}

XQ_TEST(table_reserve_storage_only_still_grows) {
    SignatureTable table;
    table.reserve(1000, /*presize_buckets=*/false);
    CHECK_EQ(table.bucket_count(), 11u);
    SplitMix64 rng(4);
    for (int i = 0; i < 1000; ++i) table.insert(rng.digest(), rec(0, 0));
    CHECK(table.rehash_count() > 0);
    CHECK(table.stats().load_factor <= 1.0);
    // Exactly 1000 entries of storage: no doubling slack.
    CHECK_EQ(table.stats().memory_bytes,
             1000 * (sizeof(Digest) + sizeof(Record) + sizeof(std::uint32_t)) +
                 std::size_t{table.bucket_count()} * sizeof(std::uint32_t));
}

XQ_TEST(table_chain_is_newest_first) {
    SignatureTable table(5);
    // Same first 8 bytes -> same bucket, whatever the bucket count.
    for (std::uint64_t i = 0; i < 4; ++i) table.insert(make_digest(42, i), rec(0, 0));
    const std::uint32_t bucket = table.bucket_of(make_digest(42, 0));
    const std::vector<std::uint32_t> chain = table.chain(bucket);
    CHECK_EQ(chain.size(), 4u);
    CHECK(chain == std::vector<std::uint32_t>({3, 2, 1, 0}));
    CHECK(table.chain(table.bucket_count()).empty());  // out of range -> empty
}

// The worst case: every key has the same first 8 bytes. Growing the table
// cannot help — just like XeshJadval's first-letter hash, a bigger table does
// not separate keys whose bucket key is identical. Lookups stay correct
// because the full 32 bytes are compared.
XQ_TEST(table_worst_case_identical_bucket_keys) {
    SignatureTable table;
    const std::uint64_t prefix = 0xDEADBEEFCAFEF00Dull;
    for (std::uint64_t i = 0; i < 1000; ++i) table.insert(make_digest(prefix, i), rec(0, 0));
    const xq::TableStats s = table.stats();
    CHECK(table.rehash_count() > 0);
    CHECK_EQ(s.longest_chain, 1000u);
    CHECK_EQ(s.empty_buckets, s.buckets - 1);
    CHECK_EQ(s.average_probes, 500.5);  // (n + 1) / 2: a linked list
    for (std::uint64_t i = 0; i < 1000; ++i) CHECK(table.contains(make_digest(prefix, i)));
    CHECK(!table.contains(make_digest(prefix, 1000)));
}

// Random digests behave like XeshJadval's good polynomial hash did: the share
// of empty buckets is about e^(-alpha), and a successful lookup needs about
// 1 + alpha/2 comparisons. The table is checked against an independent
// oracle (binary search in a sorted vector).
XQ_TEST(table_random_keys_against_oracle) {
    SplitMix64 rng(3);
    SignatureTable table;
    std::vector<Digest> keys;
    for (int i = 0; i < 50000; ++i) {
        keys.push_back(rng.digest());
        const InsertResult result = table.insert(keys.back(), rec(static_cast<std::uint16_t>(i % 100), 0));
        CHECK_EQ(result, InsertResult::Inserted);
    }
    std::vector<Digest> sorted = keys;
    std::sort(sorted.begin(), sorted.end());

    for (int i = 0; i < 50000; ++i) {
        const Digest& present = keys[static_cast<std::size_t>(rng.below(keys.size()))];
        CHECK(table.contains(present));
        const Digest absent = rng.digest();
        CHECK_EQ(table.contains(absent), std::binary_search(sorted.begin(), sorted.end(), absent));
    }

    const xq::TableStats s = table.stats();
    const double alpha = s.load_factor;
    const double empty_share = static_cast<double>(s.empty_buckets) / static_cast<double>(s.buckets);
    CHECK(alpha > 0.5 && alpha <= 1.0);
    CHECK(std::fabs(empty_share - std::exp(-alpha)) < 0.01);
    CHECK(std::fabs(s.average_probes - (1.0 + alpha / 2.0)) < 0.05);
    CHECK(s.longest_chain <= 12);
}

// No raw owning pointers -> compiler-generated copy and move are correct.
XQ_TEST(table_copy_and_move_rule_of_zero) {
    static_assert(std::is_nothrow_move_constructible_v<SignatureTable>, "cheap moves");
    SignatureTable original;
    original.insert(make_digest(1, 1), rec(1, 1));
    SignatureTable copy = original;
    original.insert(make_digest(2, 2), rec(2, 2));
    CHECK_EQ(copy.size(), 1u);
    CHECK_EQ(original.size(), 2u);
    CHECK(!copy.contains(make_digest(2, 2)));

    SignatureTable moved = std::move(original);
    CHECK_EQ(moved.size(), 2u);
    CHECK(moved.contains(make_digest(2, 2)));
}

XQ_TEST(table_chain_histogram) {
    SignatureTable table(7);
    CHECK(table.chain_histogram(0).empty());
    std::vector<std::size_t> h = table.chain_histogram(3);
    REQUIRE(h.size() == 3u);
    CHECK_EQ(h[0], 7u);  // all empty
    CHECK_EQ(h[1], 0u);
    CHECK_EQ(h[2], 0u);

    // Bucket keys 0, 7, 14 -> bucket 0 (chain of 3); 1 -> bucket 1; 9 -> bucket 2.
    for (std::uint64_t prefix : {0u, 7u, 14u, 1u, 9u}) {
        table.insert(make_digest(prefix, prefix), rec(0, 0));
    }
    h = table.chain_histogram(3);
    CHECK_EQ(h[0], 4u);  // buckets 3..6
    CHECK_EQ(h[1], 2u);  // buckets 1 and 2
    CHECK_EQ(h[2], 1u);  // bucket 0: length 3 counts in the last slot (">= 2")
    h = table.chain_histogram(5);
    REQUIRE(h.size() == 5u);
    CHECK_EQ(h[3], 1u);
    CHECK_EQ(h[4], 0u);
    h = table.chain_histogram(1);
    REQUIRE(h.size() == 1u);
    CHECK_EQ(h[0], 7u);  // one slot: every bucket

    // Random keys: the histogram covers every bucket and every entry.
    SignatureTable big;
    SplitMix64 rng(7);
    for (int i = 0; i < 5000; ++i) big.insert(rng.digest(), rec(0, 0));
    const std::vector<std::size_t> hb = big.chain_histogram(64);
    std::size_t buckets = 0;
    std::size_t entries = 0;
    for (std::size_t k = 0; k < hb.size(); ++k) {
        buckets += hb[k];
        entries += k * hb[k];
    }
    CHECK_EQ(buckets, static_cast<std::size_t>(big.bucket_count()));
    CHECK_EQ(entries, big.size());
    CHECK_EQ(hb[0], big.stats().empty_buckets);
}
