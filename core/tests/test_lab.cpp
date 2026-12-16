// test_lab.cpp — the computations behind the "How it works" and "Lab" pages.
#include <set>
#include <string>
#include <vector>

#include "check.h"
#include "xq/lab.h"
#include "xq/primes.h"
#include "xq/sha256.h"

using xq::lab::build_demo;
using xq::lab::colliding_strings;
using xq::lab::hash_dos;
using xq::lab::polynomial_hash;

XQ_TEST(lab_polynomial_hash) {
    CHECK_EQ(polynomial_hash(""), 0u);
    CHECK_EQ(polynomial_hash("A"), 65u);
    // XeshJadval's worked example: "Ali" = 'A'*31^2 + 'l'*31 + 'i'.
    CHECK_EQ(polynomial_hash("Ali"), 65u * 961u + 108u * 31u + 105u);
    CHECK_EQ(polynomial_hash("Aa"), 2112u);
    CHECK_EQ(polynomial_hash("BB"), 2112u);
    // Bytes, not characters: "oʻ" is 3 UTF-8 bytes (o, 0xCA, 0xBB).
    CHECK_EQ(polynomial_hash("o\xCA\xBB"), (111u * 31u + 0xCAu) * 31u + 0xBBu);
    // Wraps modulo 2^64 instead of overflowing (unsigned arithmetic).
    const std::string longer(40, 'z');
    std::uint64_t expected = 0;
    for (char c : longer) expected = expected * 31u + static_cast<unsigned char>(c);
    CHECK_EQ(polynomial_hash(longer), expected);
}

XQ_TEST(lab_colliding_strings_share_one_hash) {
    CHECK(colliding_strings(0).empty());
    CHECK(colliding_strings(xq::lab::kMaxCollisionBlocks + 1).empty());
    const std::vector<std::string> two = colliding_strings(2);
    REQUIRE(two.size() == 4u);
    CHECK_EQ(two[0], std::string("AaAa"));
    CHECK_EQ(two[1], std::string("AaBB"));
    CHECK_EQ(two[2], std::string("BBAa"));
    CHECK_EQ(two[3], std::string("BBBB"));

    const std::vector<std::string> many = colliding_strings(12);
    REQUIRE(many.size() == 4096u);
    const std::set<std::string> distinct(many.begin(), many.end());
    CHECK_EQ(distinct.size(), 4096u);
    const std::uint64_t h = polynomial_hash(many.front());
    std::size_t same = 0;
    for (const std::string& s : many) {
        CHECK_EQ(s.size(), 24u);
        if (polynomial_hash(s) == h) ++same;
    }
    CHECK_EQ(same, 4096u);
}

XQ_TEST(lab_hash_dos_polynomial_vs_digest) {
    const xq::lab::HashDosResult r = hash_dos(12);
    CHECK_EQ(r.blocks, 12u);
    CHECK_EQ(r.buckets, xq::next_prime(4096));  // 4099
    CHECK_EQ(r.shared_hash, polynomial_hash("AaAaAaAaAaAaAaAaAaAaAaAa"));
    // Polynomial: everything in one bucket, n(n+1)/2 comparisons.
    CHECK_EQ(r.polynomial.keys, 4096u);
    CHECK_EQ(r.polynomial.used_buckets, 1u);
    CHECK_EQ(r.polynomial.longest_chain, 4096u);
    CHECK_EQ(r.polynomial.total_comparisons, 4096ull * 4097ull / 2ull);
    // Digest: spread out; for alpha ~ 1 about 63 % of buckets are used and
    // the longest chain stays tiny.
    CHECK_EQ(r.digest.keys, 4096u);
    CHECK(r.digest.used_buckets > 2400u);
    CHECK(r.digest.longest_chain <= 8u);
    CHECK(r.digest.total_comparisons < 2u * 4096u);

    // Clamped, never empty or huge.
    CHECK_EQ(hash_dos(0).blocks, 1u);
    CHECK_EQ(hash_dos(99).blocks, xq::lab::kMaxCollisionBlocks);
}

XQ_TEST(lab_demo_records_buckets_and_rehash) {
    std::vector<std::string> words = {"Ali", "Vali", "Gulnora", "Ali"};
    for (int i = 0; i < 5; ++i) words.push_back("ism" + std::to_string(i));
    const xq::lab::Demo demo = build_demo(words, 7);  // 7 buckets
    REQUIRE(demo.steps.size() == words.size());
    CHECK_EQ(demo.table.size(), 8u);                  // "Ali" twice is stored once
    CHECK(demo.steps[3].duplicate);
    CHECK(!demo.steps[0].duplicate);
    CHECK_EQ(demo.entry_word.size(), 8u);
    CHECK_EQ(demo.entry_word[3], 4u);                 // entry 3 is words[4]

    for (const xq::lab::DemoStep& step : demo.steps) {
        CHECK_EQ(step.digest, xq::Sha256::hash(words[step.word]));
        CHECK_EQ(step.bucket, static_cast<std::uint32_t>(xq::SignatureTable::bucket_key(step.digest) % step.buckets));
    }
    // The 8th stored word makes alpha = 8/7 > 1: the table grows to 17.
    CHECK_EQ(demo.steps[8].buckets, 7u);
    CHECK_EQ(demo.steps[8].grew_to, 17u);
    CHECK_EQ(demo.table.bucket_count(), 17u);
    CHECK_EQ(demo.table.rehash_count(), 1u);
    for (std::size_t i = 0; i < 8; ++i) CHECK_EQ(demo.steps[i].grew_to, 0u);

    // Limits.
    const std::vector<std::string> too_many(xq::lab::kMaxDemoWords + 10, "x");
    CHECK_EQ(build_demo(too_many, 7).steps.size(), xq::lab::kMaxDemoWords);
    const xq::lab::Demo cut = build_demo({std::string(200, 'q')}, 7);
    CHECK_EQ(cut.steps[0].digest, xq::Sha256::hash(std::string(xq::lab::kMaxDemoWordBytes, 'q')));
    CHECK(build_demo({}, 7).steps.empty());
}
