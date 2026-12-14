// digest.cpp — hex conversion for digests.
#include "xq/digest.h"

namespace xq {
namespace {

constexpr char kHexDigits[] = "0123456789abcdef";

// Value of one hex digit, or -1.
int hex_value(char c) noexcept {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

}  // namespace

std::string to_hex(const Digest& digest) {
    std::string out;
    out.reserve(kDigestSize * 2);
    for (std::uint8_t byte : digest.bytes) {
        out.push_back(kHexDigits[byte >> 4]);
        out.push_back(kHexDigits[byte & 0x0F]);
    }
    return out;
}

std::optional<Digest> parse_hex(std::string_view text) {
    if (text.size() != kDigestSize * 2) {
        return std::nullopt;
    }
    Digest digest;
    for (std::size_t i = 0; i < kDigestSize; ++i) {
        const int high = hex_value(text[2 * i]);
        const int low = hex_value(text[2 * i + 1]);
        if (high < 0 || low < 0) {
            return std::nullopt;
        }
        digest.bytes[i] = static_cast<std::uint8_t>((high << 4) | low);
    }
    return digest;
}

}  // namespace xq
