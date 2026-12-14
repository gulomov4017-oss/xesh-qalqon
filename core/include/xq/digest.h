// digest.h — a SHA-256 digest (32 raw bytes) as a small value type.
//
// Keys are kept as raw bytes, not as 64-character hex text: half the memory
// (32 bytes instead of 64 plus std::string overhead) and comparison is a plain
// byte compare. Hex is only for people: input fields, reports, the UI.
#ifndef XQ_DIGEST_H
#define XQ_DIGEST_H

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

namespace xq {

inline constexpr std::size_t kDigestSize = 32;

struct Digest {
    std::array<std::uint8_t, kDigestSize> bytes{};
};

// std::array compares element by element as unsigned bytes: the same order as
// memcmp() and as sorting the lowercase hex strings.
inline bool operator==(const Digest& a, const Digest& b) { return a.bytes == b.bytes; }
inline bool operator!=(const Digest& a, const Digest& b) { return !(a == b); }
inline bool operator<(const Digest& a, const Digest& b) { return a.bytes < b.bytes; }

// 64 lowercase hex characters.
std::string to_hex(const Digest& digest);

// Accepts exactly 64 hex characters, upper or lower case, and nothing else:
// no whitespace, no "0x" prefix. Any other input gives std::nullopt.
std::optional<Digest> parse_hex(std::string_view text);

}  // namespace xq

#endif  // XQ_DIGEST_H
