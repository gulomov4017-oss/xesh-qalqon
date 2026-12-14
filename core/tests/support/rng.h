// rng.h — deterministic pseudo-random numbers for tests and benchmarks.
//
// SplitMix64: tiny, fast, statistically good enough for test data. Same seed,
// same sequence on every machine, so a failing test fails the same way again.
// NOT for anything security-related.
#ifndef XQ_TESTS_RNG_H
#define XQ_TESTS_RNG_H

#include <cstdint>

#include "xq/digest.h"

namespace xqtest {

class SplitMix64 {
public:
    explicit SplitMix64(std::uint64_t seed) : state_(seed) {}

    std::uint64_t next() {
        std::uint64_t z = (state_ += 0x9E3779B97F4A7C15ull);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
        return z ^ (z >> 31);
    }

    // Uniform-ish in [0, bound). The tiny modulo bias is irrelevant here.
    std::uint64_t below(std::uint64_t bound) { return next() % bound; }

    std::uint8_t byte() { return static_cast<std::uint8_t>(next()); }

    xq::Digest digest() {
        xq::Digest d;
        for (std::size_t i = 0; i < xq::kDigestSize; i += 8) {
            std::uint64_t word = next();
            for (std::size_t k = 0; k < 8; ++k) {
                d.bytes[i + k] = static_cast<std::uint8_t>(word);
                word >>= 8;
            }
        }
        return d;
    }

private:
    std::uint64_t state_;
};

}  // namespace xqtest

#endif  // XQ_TESTS_RNG_H
