// primes.cpp — trial division. Called about 20 times while a table grows to
// a million entries, each call costs microseconds: no need for anything
// cleverer.
#include "xq/primes.h"

namespace xq {

bool is_prime(std::uint32_t n) noexcept {
    if (n < 2) return false;
    if (n < 4) return true;  // 2, 3
    if (n % 2 == 0 || n % 3 == 0) return false;
    // Every prime > 3 is 6k - 1 or 6k + 1. 64-bit i so i * i cannot overflow.
    for (std::uint64_t i = 5; i * i <= n; i += 6) {
        if (n % i == 0 || n % (i + 2) == 0) return false;
    }
    return true;
}

std::uint32_t next_prime(std::uint32_t n) noexcept {
    if (n > kLargestPrime32) return 0;
    if (n <= 2) return 2;
    std::uint32_t candidate = (n % 2 == 0) ? n + 1 : n;
    while (!is_prime(candidate)) {
        candidate += 2;  // cannot overflow: kLargestPrime32 stops the loop first
    }
    return candidate;
}

}  // namespace xq
