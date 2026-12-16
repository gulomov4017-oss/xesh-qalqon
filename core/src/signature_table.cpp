// signature_table.cpp — see signature_table.h for the design.
#include "xq/signature_table.h"

#include <algorithm>

#include "xq/primes.h"

namespace xq {

SignatureTable::SignatureTable(std::uint32_t initial_buckets)
    : heads_(next_prime(std::max<std::uint32_t>(initial_buckets, 2u)), kNoEntry) {}

void SignatureTable::reserve(std::size_t expected_entries, bool presize_buckets) {
    const std::size_t target = std::min(expected_entries, kMaxEntries);
    keys_.reserve(target);
    records_.reserve(target);
    next_.reserve(target);
    if (presize_buckets && target > heads_.size()) {
        std::uint32_t buckets = next_prime(static_cast<std::uint32_t>(target));
        if (buckets == 0) buckets = kLargestPrime32;
        rebuild(buckets);  // a planned resize, so rehash_count_ is not increased
    }
}

std::uint64_t SignatureTable::bucket_key(const Digest& key) noexcept {
    std::uint64_t value = 0;
    for (std::size_t i = 0; i < 8; ++i) {
        value = (value << 8) | key.bytes[i];
    }
    return value;
}

std::uint32_t SignatureTable::bucket_of(const Digest& key) const noexcept {
    // The remainder is < heads_.size() <= 2^32 - 1, so it fits in 32 bits.
    return static_cast<std::uint32_t>(bucket_key(key) % heads_.size());
}

std::uint32_t SignatureTable::find_index(const Digest& key) const noexcept {
    for (std::uint32_t i = heads_[bucket_of(key)]; i != kNoEntry; i = next_[i]) {
        if (keys_[i] == key) {
            return i;
        }
    }
    return kNoEntry;
}

const Record* SignatureTable::find(const Digest& key) const noexcept {
    const std::uint32_t index = find_index(key);
    return index == kNoEntry ? nullptr : &records_[index];
}

InsertResult SignatureTable::insert(const Digest& key, Record record) {
    if (find_index(key) != kNoEntry) {
        return InsertResult::Duplicate;
    }
    if (keys_.size() >= kMaxEntries) {
        return InsertResult::Full;
    }

    // New entry i goes to the FRONT of its chain: O(1), no walk needed.
    // (We already walked the chain above, but only to look for a duplicate.)
    const auto index = static_cast<std::uint32_t>(keys_.size());
    const std::uint32_t bucket = bucket_of(key);
    keys_.push_back(key);
    records_.push_back(record);
    next_.push_back(heads_[bucket]);
    heads_[bucket] = index;

    // Load factor alpha = n / m > 1.0  <=>  n > m (integer compare, no doubles).
    if (keys_.size() > heads_.size()) {
        grow();
    }
    return InsertResult::Inserted;
}

void SignatureTable::grow() {
    const std::uint32_t buckets = bucket_count();
    if (buckets > (kNoEntry - 1) / 2) {
        return;  // cannot double within 32 bits; chains just get longer
    }
    const std::uint32_t target = next_prime(2 * buckets + 1);
    if (target == 0) {
        return;
    }
    rebuild(target);
    ++rehash_count_;
}

// Rehash: new bucket array, then relink every entry. Keys and records do not
// move — only the 32-bit links change, so nothing is allocated per entry.
// Entries are relinked in index order and each goes to the front of its
// chain, so every chain stays in "newest first" order, just like insert().
void SignatureTable::rebuild(std::uint32_t new_bucket_count) {
    heads_.assign(new_bucket_count, kNoEntry);
    const auto count = static_cast<std::uint32_t>(keys_.size());
    for (std::uint32_t i = 0; i < count; ++i) {
        const std::uint32_t bucket = bucket_of(keys_[i]);
        next_[i] = heads_[bucket];
        heads_[bucket] = i;
    }
}

std::vector<std::uint32_t> SignatureTable::chain(std::uint32_t bucket) const {
    std::vector<std::uint32_t> out;
    if (bucket >= heads_.size()) {
        return out;
    }
    for (std::uint32_t i = heads_[bucket]; i != kNoEntry; i = next_[i]) {
        out.push_back(i);
    }
    return out;
}

TableStats SignatureTable::stats() const {
    TableStats s;
    s.entries = keys_.size();
    s.buckets = heads_.size();
    s.rehash_count = rehash_count_;

    // A key at position k of its chain (1-based) needs k comparisons to be
    // found, so a chain of length L costs 1 + 2 + ... + L = L(L+1)/2 in total.
    std::uint64_t total_probes = 0;
    for (std::uint32_t head : heads_) {
        std::size_t length = 0;
        for (std::uint32_t i = head; i != kNoEntry; i = next_[i]) {
            ++length;
        }
        if (length == 0) ++s.empty_buckets;
        s.longest_chain = std::max(s.longest_chain, length);
        total_probes += static_cast<std::uint64_t>(length) * (length + 1) / 2;
    }

    const std::size_t used_buckets = s.buckets - s.empty_buckets;
    const auto n = static_cast<double>(s.entries);
    s.average_chain = used_buckets == 0 ? 0.0 : n / static_cast<double>(used_buckets);
    s.load_factor = s.buckets == 0 ? 0.0 : n / static_cast<double>(s.buckets);
    s.average_probes = s.entries == 0 ? 0.0 : static_cast<double>(total_probes) / n;
    s.memory_bytes = keys_.capacity() * sizeof(Digest) + records_.capacity() * sizeof(Record) +
                     (next_.capacity() + heads_.capacity()) * sizeof(std::uint32_t);
    return s;
}

std::vector<std::size_t> SignatureTable::chain_histogram(std::size_t slots) const {
    std::vector<std::size_t> out(slots, 0);
    if (slots == 0) {
        return out;
    }
    for (std::uint32_t head : heads_) {
        std::size_t length = 0;
        for (std::uint32_t i = head; i != kNoEntry; i = next_[i]) {
            ++length;
        }
        ++out[std::min(length, slots - 1)];
    }
    return out;
}

}  // namespace xq
