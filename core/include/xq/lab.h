// lab.h — the computations behind the site's "How it works" and "Lab" pages.
//
// The pages only draw what this code returns. Keeping it in C++ (and in the
// same WebAssembly module as the scanner) means the demonstrations run the
// real SignatureTable and the real Sha256, not a JavaScript imitation.
//
//   * polynomial_hash: XeshJadval's string hash h = h*31 + c. Shown next to
//     the digest-based bucket to explain HashDoS.
//   * colliding_strings: strings built from the blocks "Aa" and "BB", which
//     all share one polynomial hash.
//   * hash_dos: where those strings land with the polynomial hash and with
//     the digest-based bucket key that SignatureTable uses.
//   * build_demo: a small SignatureTable filled with the SHA-256 of a few
//     words, with a record of every insert (bucket, rehash).
#ifndef XQ_LAB_H
#define XQ_LAB_H

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "xq/digest.h"
#include "xq/signature_table.h"

namespace xq::lab {

// h = h*31 + byte over the UTF-8 bytes, modulo 2^64 (unsigned wrap-around),
// starting from h = 0. Same as XeshJadval::polinomialXesh.
std::uint64_t polynomial_hash(std::string_view text) noexcept;

// Most blocks accepted: 2^16 = 65 536 strings of 32 characters (2 MiB).
inline constexpr unsigned kMaxCollisionBlocks = 16;

// All 2^blocks strings made of `blocks` two-letter blocks, each "Aa" or
// "BB", in binary counting order ("AaAa", "AaBB", "BBAa", "BBBB").
//
// Why they collide: "Aa" -> 65*31 + 97 = 2112 and "BB" -> 66*31 + 66 = 2112.
// For two strings X and Y, h(XY) = h(X) * 31^|Y| + h(Y), so swapping a block
// for another block with the same hash and the same length never changes the
// result. Empty for blocks == 0 or blocks > kMaxCollisionBlocks.
std::vector<std::string> colliding_strings(unsigned blocks);

// How keys spread over `buckets` chained buckets.
struct Spread {
    std::size_t keys = 0;
    std::size_t buckets = 0;
    std::size_t used_buckets = 0;     // buckets with at least one key
    std::size_t longest_chain = 0;    // worst case for one lookup
    // Comparisons to find every key once: a chain of length L costs
    // 1 + 2 + ... + L = L(L+1)/2 (same rule as TableStats::average_probes).
    std::uint64_t total_comparisons = 0;
};

struct HashDosResult {
    unsigned blocks = 0;
    std::uint32_t buckets = 0;        // next prime >= number of keys
    std::uint64_t shared_hash = 0;    // the polynomial hash all keys have
    Spread polynomial;                // bucket = polynomial_hash % buckets
    Spread digest;                    // bucket = SignatureTable::bucket_key(SHA-256) % buckets
};

// Both bucket choices for colliding_strings(blocks), with the same number of
// buckets. blocks is clamped to 1..kMaxCollisionBlocks.
HashDosResult hash_dos(unsigned blocks);

// One insert into the demonstration table.
struct DemoStep {
    std::size_t word = 0;             // index into the words given
    Digest digest;                    // SHA-256 of the word's bytes
    std::uint32_t buckets = 0;        // bucket count before this insert
    std::uint32_t bucket = 0;         // where the word went (at that moment)
    bool duplicate = false;           // same word as an earlier one: not stored
    std::uint32_t grew_to = 0;        // bucket count after a rehash it caused, else 0
};

struct Demo {
    SignatureTable table;
    std::vector<DemoStep> steps;
    std::vector<std::size_t> entry_word;  // entry index in the table -> word index
};

// Most words and longest word the demonstration accepts.
inline constexpr std::size_t kMaxDemoWords = 64;
inline constexpr std::size_t kMaxDemoWordBytes = 64;

// Inserts SHA-256(word) for each word, in order, into a SignatureTable that
// starts with `initial_buckets` buckets (rounded up to a prime, as always).
// Words past kMaxDemoWords are ignored; longer words are cut to
// kMaxDemoWordBytes bytes.
Demo build_demo(const std::vector<std::string>& words, std::uint32_t initial_buckets);

}  // namespace xq::lab

#endif  // XQ_LAB_H
