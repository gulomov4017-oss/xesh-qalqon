// primes.h — prime numbers for bucket counts.
#ifndef XQ_PRIMES_H
#define XQ_PRIMES_H

#include <cstdint>

namespace xq {

// Largest prime that fits in 32 bits.
inline constexpr std::uint32_t kLargestPrime32 = 4294967291u;

bool is_prime(std::uint32_t n) noexcept;

// Smallest prime >= n, or 0 when no such prime fits in 32 bits
// (n > kLargestPrime32).
std::uint32_t next_prime(std::uint32_t n) noexcept;

}  // namespace xq

#endif  // XQ_PRIMES_H
