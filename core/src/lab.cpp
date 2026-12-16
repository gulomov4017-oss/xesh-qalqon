// lab.cpp — see lab.h.
#include "xq/lab.h"

#include <algorithm>

#include "xq/primes.h"
#include "xq/sha256.h"

namespace xq::lab {

namespace {

// Chain lengths -> Spread. Shared by both bucket choices, so the comparison
// between them is only about where the keys land.
Spread spread_of(const std::vector<std::uint32_t>& bucket_of_key, std::uint32_t buckets) {
    Spread s;
    s.keys = bucket_of_key.size();
    s.buckets = buckets;
    std::vector<std::size_t> length(buckets, 0);
    for (std::uint32_t b : bucket_of_key) {
        ++length[b];
    }
    for (std::size_t l : length) {
        if (l > 0) ++s.used_buckets;
        s.longest_chain = std::max(s.longest_chain, l);
        s.total_comparisons += static_cast<std::uint64_t>(l) * (l + 1) / 2;
    }
    return s;
}

}  // namespace

std::uint64_t polynomial_hash(std::string_view text) noexcept {
    std::uint64_t h = 0;
    for (char c : text) {
        h = h * 31u + static_cast<unsigned char>(c);
    }
    return h;
}

std::vector<std::string> colliding_strings(unsigned blocks) {
    std::vector<std::string> out;
    if (blocks == 0 || blocks > kMaxCollisionBlocks) {
        return out;
    }
    const std::size_t count = std::size_t{1} << blocks;
    out.reserve(count);
    for (std::size_t n = 0; n < count; ++n) {
        std::string s;
        s.reserve(2 * blocks);
        for (unsigned i = 0; i < blocks; ++i) {
            const bool bb = ((n >> (blocks - 1 - i)) & 1u) != 0;
            s += bb ? "BB" : "Aa";
        }
        out.push_back(std::move(s));
    }
    return out;
}

HashDosResult hash_dos(unsigned blocks) {
    HashDosResult r;
    r.blocks = std::clamp(blocks, 1u, kMaxCollisionBlocks);
    const std::vector<std::string> keys = colliding_strings(r.blocks);
    r.buckets = next_prime(static_cast<std::uint32_t>(keys.size()));
    r.shared_hash = polynomial_hash(keys.front());

    std::vector<std::uint32_t> poly;
    std::vector<std::uint32_t> digest;
    poly.reserve(keys.size());
    digest.reserve(keys.size());
    for (const std::string& key : keys) {
        poly.push_back(static_cast<std::uint32_t>(polynomial_hash(key) % r.buckets));
        digest.push_back(static_cast<std::uint32_t>(SignatureTable::bucket_key(Sha256::hash(key)) % r.buckets));
    }
    r.polynomial = spread_of(poly, r.buckets);
    r.digest = spread_of(digest, r.buckets);
    return r;
}

Demo build_demo(const std::vector<std::string>& words, std::uint32_t initial_buckets) {
    Demo demo{SignatureTable(initial_buckets), {}, {}};
    const std::size_t count = std::min(words.size(), kMaxDemoWords);
    demo.steps.reserve(count);
    for (std::size_t w = 0; w < count; ++w) {
        const std::string_view word = std::string_view(words[w]).substr(0, kMaxDemoWordBytes);
        DemoStep step;
        step.word = w;
        step.digest = Sha256::hash(word);
        step.buckets = demo.table.bucket_count();
        step.bucket = demo.table.bucket_of(step.digest);
        const std::size_t rehashes_before = demo.table.rehash_count();
        const InsertResult result = demo.table.insert(step.digest, Record{});
        step.duplicate = result == InsertResult::Duplicate;
        if (result == InsertResult::Inserted) {
            demo.entry_word.push_back(w);
        }
        if (demo.table.rehash_count() != rehashes_before) {
            step.grew_to = demo.table.bucket_count();
        }
        demo.steps.push_back(step);
    }
    return demo;
}

}  // namespace xq::lab
