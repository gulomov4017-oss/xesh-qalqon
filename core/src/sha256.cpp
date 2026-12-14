// sha256.cpp — SHA-256 as specified in FIPS 180-4: functions (4.1.2),
// constants (4.2.2), padding (5.1.1), initial hash value (5.3.3) and the hash
// computation (6.2.2).
//
// Portable C++17: 32-bit words are assembled from bytes with shifts, so the
// code does not depend on the CPU's byte order or on pointer alignment, and
// all arithmetic is on unsigned types (wrap-around is defined, no UB).
#include "xq/sha256.h"

#include <algorithm>
#include <cstring>
#include <type_traits>

namespace xq {
namespace {

// H(0): first 32 bits of the fractional parts of the square roots of the
// first 8 primes. "Nothing up my sleeve" numbers — anyone can recompute them.
constexpr std::array<std::uint32_t, 8> kInitialState = {
    0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
    0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u,
};

// K: first 32 bits of the fractional parts of the cube roots of the first 64
// primes. Recomputed with exact integer arithmetic before being written here.
constexpr std::array<std::uint32_t, 64> kRoundConstants = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u,
};

// Rotate right. Only called with constant n in 2..25, never 0 or 32 (a shift
// by 32 would be undefined behaviour for a 32-bit value).
constexpr std::uint32_t rotr(std::uint32_t x, unsigned n) noexcept {
    return (x >> n) | (x << (32u - n));
}

// The six logical functions of FIPS 180-4, 4.1.2.
constexpr std::uint32_t choose(std::uint32_t x, std::uint32_t y, std::uint32_t z) noexcept {
    return (x & y) ^ (~x & z);  // each bit: x ? y : z
}
constexpr std::uint32_t majority(std::uint32_t x, std::uint32_t y, std::uint32_t z) noexcept {
    return (x & y) ^ (x & z) ^ (y & z);  // each bit: the value at least two inputs agree on
}
constexpr std::uint32_t big_sigma0(std::uint32_t x) noexcept { return rotr(x, 2) ^ rotr(x, 13) ^ rotr(x, 22); }
constexpr std::uint32_t big_sigma1(std::uint32_t x) noexcept { return rotr(x, 6) ^ rotr(x, 11) ^ rotr(x, 25); }
constexpr std::uint32_t small_sigma0(std::uint32_t x) noexcept { return rotr(x, 7) ^ rotr(x, 18) ^ (x >> 3); }
constexpr std::uint32_t small_sigma1(std::uint32_t x) noexcept { return rotr(x, 17) ^ rotr(x, 19) ^ (x >> 10); }

// SHA-256 reads and writes words big-endian (most significant byte first).
std::uint32_t load_be32(const std::uint8_t* p) noexcept {
    return (std::uint32_t{p[0]} << 24) | (std::uint32_t{p[1]} << 16) |
           (std::uint32_t{p[2]} << 8) | std::uint32_t{p[3]};
}

void store_be32(std::uint8_t* p, std::uint32_t value) noexcept {
    p[0] = static_cast<std::uint8_t>(value >> 24);
    p[1] = static_cast<std::uint8_t>(value >> 16);
    p[2] = static_cast<std::uint8_t>(value >> 8);
    p[3] = static_cast<std::uint8_t>(value);
}

void store_be64(std::uint8_t* p, std::uint64_t value) noexcept {
    for (std::size_t i = 0; i < 8; ++i) {
        p[7 - i] = static_cast<std::uint8_t>(value >> (8 * i));
    }
}

}  // namespace

Sha256::Sha256() noexcept { reset(); }

void Sha256::reset() noexcept {
    state_ = kInitialState;
    buffer_.fill(0);
    buffered_ = 0;
    total_bytes_ = 0;
}

// One 64-byte block (FIPS 180-4, 6.2.2).
void Sha256::compress(const std::uint8_t* block) noexcept {
    // 1. Message schedule: 16 words from the block, 48 more derived from them.
    std::array<std::uint32_t, 64> w;
    for (std::size_t t = 0; t < 16; ++t) {
        w[t] = load_be32(block + 4 * t);
    }
    for (std::size_t t = 16; t < 64; ++t) {
        w[t] = small_sigma1(w[t - 2]) + w[t - 7] + small_sigma0(w[t - 15]) + w[t - 16];
    }

    // 2. Eight working variables start from the current hash value.
    std::uint32_t a = state_[0];
    std::uint32_t b = state_[1];
    std::uint32_t c = state_[2];
    std::uint32_t d = state_[3];
    std::uint32_t e = state_[4];
    std::uint32_t f = state_[5];
    std::uint32_t g = state_[6];
    std::uint32_t h = state_[7];

    // 3. 64 rounds. All additions are modulo 2^32 (unsigned wrap-around).
    for (std::size_t t = 0; t < 64; ++t) {
        const std::uint32_t t1 = h + big_sigma1(e) + choose(e, f, g) + kRoundConstants[t] + w[t];
        const std::uint32_t t2 = big_sigma0(a) + majority(a, b, c);
        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = c;
        c = b;
        b = a;
        a = t1 + t2;
    }

    // 4. Add the result into the hash value.
    state_[0] += a;
    state_[1] += b;
    state_[2] += c;
    state_[3] += d;
    state_[4] += e;
    state_[5] += f;
    state_[6] += g;
    state_[7] += h;
}

void Sha256::update(const std::uint8_t* data, std::size_t length) noexcept {
    static_assert(std::is_same_v<decltype(total_bytes_), std::uint64_t>,
                  "the message length must be counted in 64 bits, also on wasm32");
    if (length == 0) {
        return;
    }
    total_bytes_ += length;

    // Top up a partially filled block first.
    if (buffered_ > 0) {
        const std::size_t take = std::min(kBlockSize - buffered_, length);
        std::memcpy(buffer_.data() + buffered_, data, take);
        buffered_ += take;
        data += take;
        length -= take;
        if (buffered_ < kBlockSize) {
            return;
        }
        compress(buffer_.data());
        buffered_ = 0;
    }

    // Whole blocks straight from the caller's memory: no copy.
    while (length >= kBlockSize) {
        compress(data);
        data += kBlockSize;
        length -= kBlockSize;
    }

    // Keep the tail for the next update() or final().
    if (length > 0) {
        std::memcpy(buffer_.data(), data, length);
        buffered_ = length;
    }
}

void Sha256::update(std::string_view text) noexcept {
    update(reinterpret_cast<const std::uint8_t*>(text.data()), text.size());
}

// Padding (FIPS 180-4, 5.1.1): append one 1-bit (byte 0x80), then zeros until
// 8 bytes are left in the block, then the message length in BITS as a 64-bit
// big-endian number. If the length does not fit, one extra block is needed.
Digest Sha256::final() noexcept {
    const std::uint64_t bit_length = total_bytes_ * 8u;  // modulo 2^64, as the standard says

    buffer_[buffered_++] = 0x80;
    if (buffered_ > kBlockSize - 8) {
        std::memset(buffer_.data() + buffered_, 0, kBlockSize - buffered_);
        compress(buffer_.data());
        buffered_ = 0;
    }
    std::memset(buffer_.data() + buffered_, 0, kBlockSize - 8 - buffered_);
    store_be64(buffer_.data() + kBlockSize - 8, bit_length);
    compress(buffer_.data());

    Digest out;
    for (std::size_t i = 0; i < state_.size(); ++i) {
        store_be32(out.bytes.data() + 4 * i, state_[i]);
    }
    reset();
    return out;
}

Digest Sha256::hash(const std::uint8_t* data, std::size_t length) noexcept {
    Sha256 hasher;
    hasher.update(data, length);
    return hasher.final();
}

Digest Sha256::hash(std::string_view text) noexcept {
    Sha256 hasher;
    hasher.update(text);
    return hasher.final();
}

}  // namespace xq
