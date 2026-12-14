// sha256.h — streaming SHA-256 (FIPS 180-4), implemented from the standard.
//
// "Streaming" means the message is fed in pieces with update(): a multi-GB
// file is hashed a few MiB at a time and never has to be in memory at once.
// The browser's Web Crypto API cannot do this — crypto.subtle.digest() takes
// the whole message as one buffer — which is one reason this project has its
// own implementation.
#ifndef XQ_SHA256_H
#define XQ_SHA256_H

#include <array>
#include <cstddef>
#include <cstdint>
#include <string_view>

#include "xq/digest.h"

namespace xq {

class Sha256 {
public:
    static constexpr std::size_t kBlockSize = 64;  // bytes per compression step

    Sha256() noexcept;

    // Feeds the next `length` bytes of the message. `data` may be nullptr
    // when `length` is 0 (an empty file).
    void update(const std::uint8_t* data, std::size_t length) noexcept;
    void update(std::string_view text) noexcept;

    // Pads the message, returns its digest and resets the object, so one
    // instance can hash file after file.
    Digest final() noexcept;

    void reset() noexcept;

    // Bytes fed since the last reset.
    std::uint64_t bytes_processed() const noexcept { return total_bytes_; }

    // One-shot helpers.
    static Digest hash(const std::uint8_t* data, std::size_t length) noexcept;
    static Digest hash(std::string_view text) noexcept;

private:
    void compress(const std::uint8_t* block) noexcept;

    std::array<std::uint32_t, 8> state_{};            // H0..H7
    std::array<std::uint8_t, kBlockSize> buffer_{};   // partial block waiting for more input
    std::size_t buffered_ = 0;                        // bytes used in buffer_ (0..63)
    // Must be 64-bit everywhere. std::size_t is only 32 bits on wasm32, so a
    // size_t counter would wrap after 4 GiB, the length written into the
    // padding would be wrong, and every file over 4 GiB would get a wrong
    // hash — silently. (Same lesson as std::uint64_t in XeshJadval.)
    std::uint64_t total_bytes_ = 0;
};

}  // namespace xq

#endif  // XQ_SHA256_H
