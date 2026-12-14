// test_sha256.cpp — xq::Sha256 against published and independent reference
// values. Every expected digest below was recomputed with Python's hashlib
// (OpenSSL) before being written here; none comes from memory.
#include <algorithm>
#include <iterator>
#include <string>
#include <type_traits>
#include <vector>

#include "check.h"
#include "support/rng.h"
#include "xq/digest.h"
#include "xq/sha256.h"

using xq::Sha256;
using xqtest::SplitMix64;

namespace {

std::string hex_of(std::string_view message) { return xq::to_hex(Sha256::hash(message)); }

// bytes[i] = (i * 7 + 3) & 0xFF — a fixed, non-repeating-looking pattern.
std::vector<std::uint8_t> pattern(std::size_t length) {
    std::vector<std::uint8_t> out(length);
    for (std::size_t i = 0; i < length; ++i) {
        out[i] = static_cast<std::uint8_t>((i * 7 + 3) & 0xFF);
    }
    return out;
}

}  // namespace

// FIPS 180-2 Appendix B / NIST CSRC example messages.
XQ_TEST(sha256_nist_vectors) {
    CHECK_EQ(hex_of(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    CHECK_EQ(hex_of("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    // 448 bits: the length field no longer fits in the first block.
    CHECK_EQ(hex_of("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
             "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    // 896 bits.
    CHECK_EQ(hex_of("abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmno"
                    "ijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu"),
             "cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1");
}

XQ_TEST(sha256_one_million_a) {
    const char* expected = "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0";
    CHECK_EQ(hex_of(std::string(1000000, 'a')), expected);

    // The same message streamed in 1000 pieces of 1000 bytes.
    const std::string piece(1000, 'a');
    Sha256 hasher;
    for (int i = 0; i < 1000; ++i) hasher.update(piece);
    CHECK_EQ(hasher.bytes_processed(), 1000000u);
    CHECK_EQ(xq::to_hex(hasher.final()), expected);
}

// Lengths around the padding boundaries: 55 is the longest message that fits
// in one block with its length field, 56 needs a second block, 64 is exactly
// one block of data, and so on.
XQ_TEST(sha256_padding_boundaries) {
    struct Case {
        std::size_t length;
        const char* hex;
    };
    const Case cases[] = {
        {1, "084fed08b978af4d7d196a7446a86b58009e636b611db16211b65a9aadff29c5"},
        {55, "e7313d333c272e639f790978283f9eb392e843d0f29b7016828bb1daa4aac70b"},
        {56, "4324d65f3c103567f5589c710bc08f8523f929a9272e3af36fc968e52abc6c27"},
        {57, "35df609437dcfea3279283ab79fd554e2bf78f8f7ae2de532d8ee300b09e8f73"},
        {63, "81c80242132f230c3bd41b3e63bbcff16107339549214a99614ff26664625055"},
        {64, "39e3d7b6b5d075d37d053ad89b24b41bef4f3c29760c84447cab3f3be1882241"},
        {65, "aacca6ff74fdbb296d165a45cecfa04e5127bc008770fbbdd48006f2d2fae95e"},
        {119, "9ce7368e4daf32341631b492e80359dc9f594b48453cd0dd5bf0b19279cc177e"},
        {120, "7836b787757e95e58b3ca5aec90b1b004e8deba1e50e9675af9cabf1a13a04b5"},
        {127, "a8d23e75d936f303d248888d9b165ee543f4cbafcad3c9dd2a79bd84faa11d07"},
        {128, "d2742f1f4ac6bb7ca2b239ee18402ba8b3f9f8e652d2a72973c2b9ba11c08cf6"},
        {129, "307f8fc2c1622b92762e818d39a185d4d667ad49a4b07ceae1f4afa008a93ec4"},
        {1000, "1e9bc38cbf860b9ec31918b065f9b52476c549a782e0e7990bed8ce3868d2371"},
    };
    for (const Case& c : cases) {
        const std::vector<std::uint8_t> message = pattern(c.length);
        CHECK_EQ(xq::to_hex(Sha256::hash(message.data(), message.size())), c.hex);
    }
}

// However a message is cut into update() calls, the digest must not change.
XQ_TEST(sha256_streaming_split_invariance) {
    SplitMix64 rng(2026);
    for (std::size_t length = 0; length <= 300; ++length) {
        const std::vector<std::uint8_t> message = pattern(length);
        const xq::Digest one_shot = Sha256::hash(message.data(), message.size());

        Sha256 byte_by_byte;
        for (std::uint8_t b : message) byte_by_byte.update(&b, 1);
        CHECK_EQ(byte_by_byte.final(), one_shot);

        Sha256 random_pieces;
        std::size_t at = 0;
        while (at < length) {
            const std::size_t piece = std::min<std::size_t>(length - at, 1 + rng.below(130));
            random_pieces.update(message.data() + at, piece);
            at += piece;
        }
        CHECK_EQ(random_pieces.final(), one_shot);
    }

    // Every possible two-piece split of a 1000-byte message.
    const std::vector<std::uint8_t> message = pattern(1000);
    const xq::Digest one_shot = Sha256::hash(message.data(), message.size());
    for (std::size_t cut = 0; cut <= message.size(); ++cut) {
        Sha256 hasher;
        hasher.update(message.data(), cut);
        hasher.update(message.data() + cut, message.size() - cut);
        CHECK_EQ(hasher.final(), one_shot);
    }
}

XQ_TEST(sha256_reusable_after_final) {
    Sha256 hasher;
    hasher.update("abc");
    CHECK_EQ(xq::to_hex(hasher.final()), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    CHECK_EQ(hasher.bytes_processed(), 0u);  // final() reset the object
    CHECK_EQ(xq::to_hex(hasher.final()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
}

XQ_TEST(sha256_empty_update_with_null_pointer) {
    Sha256 hasher;
    hasher.update(nullptr, 0);  // an empty file: File.slice() of length 0
    CHECK_EQ(xq::to_hex(hasher.final()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
}

XQ_TEST(sha256_length_counter_is_64_bit) {
    // On wasm32 std::size_t is 32 bits; the message length must not be.
    static_assert(std::is_same_v<decltype(Sha256{}.bytes_processed()), std::uint64_t>,
                  "message length must be counted in 64 bits");
    Sha256 hasher;
    const std::vector<std::uint8_t> block = pattern(100);
    for (int i = 0; i < 3; ++i) hasher.update(block.data(), block.size());
    CHECK_EQ(hasher.bytes_processed(), 300u);
}

// EICAR self-test hash. The 68-byte EICAR test string is stored XOR-encoded
// with 0x5A, so neither this repository nor the compiled test binary contains
// the literal string (antivirus software would flag them). It is decoded in
// memory only, hashed, and wiped. The expected digest was computed from the
// string published on eicar.org with both coreutils sha256sum and Python
// hashlib (eicar.org itself publishes no hash).
XQ_TEST(eicar_self_test_hash) {
    const std::uint8_t encoded[] = {
        0x02, 0x6f, 0x15, 0x7b, 0x0a, 0x7f, 0x1a, 0x1b, 0x0a, 0x01, 0x6e, 0x06,
        0x0a, 0x00, 0x02, 0x6f, 0x6e, 0x72, 0x0a, 0x04, 0x73, 0x6d, 0x19, 0x19,
        0x73, 0x6d, 0x27, 0x7e, 0x1f, 0x13, 0x19, 0x1b, 0x08, 0x77, 0x09, 0x0e,
        0x1b, 0x14, 0x1e, 0x1b, 0x08, 0x1e, 0x77, 0x1b, 0x14, 0x0e, 0x13, 0x0c,
        0x13, 0x08, 0x0f, 0x09, 0x77, 0x0e, 0x1f, 0x09, 0x0e, 0x77, 0x1c, 0x13,
        0x16, 0x1f, 0x7b, 0x7e, 0x12, 0x71, 0x12, 0x70,
    };
    static_assert(sizeof encoded == 68, "the EICAR test file is exactly 68 bytes");

    std::vector<std::uint8_t> decoded(std::begin(encoded), std::end(encoded));
    for (std::uint8_t& b : decoded) b = static_cast<std::uint8_t>(b ^ 0x5A);
    const xq::Digest digest = Sha256::hash(decoded.data(), decoded.size());
    std::fill(decoded.begin(), decoded.end(), std::uint8_t{0});

    CHECK_EQ(xq::to_hex(digest), "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f");
}

XQ_TEST(digest_hex_round_trip_and_strict_parsing) {
    const std::string lower = "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f";
    std::string upper = lower;
    std::transform(upper.begin(), upper.end(), upper.begin(),
                   [](char c) { return (c >= 'a' && c <= 'f') ? static_cast<char>(c - 'a' + 'A') : c; });

    const auto parsed = xq::parse_hex(lower);
    REQUIRE(parsed.has_value());
    CHECK_EQ(xq::to_hex(*parsed), lower);
    const auto parsed_upper = xq::parse_hex(upper);
    REQUIRE(parsed_upper.has_value());
    CHECK_EQ(*parsed_upper, *parsed);

    CHECK(!xq::parse_hex("").has_value());
    CHECK(!xq::parse_hex(lower.substr(1)).has_value());           // 63 chars
    CHECK(!xq::parse_hex(lower + "0").has_value());               // 65 chars
    CHECK(!xq::parse_hex(" " + lower.substr(1)).has_value());     // whitespace
    CHECK(!xq::parse_hex("0x" + lower.substr(2)).has_value());    // prefix
    CHECK(!xq::parse_hex("g" + lower.substr(1)).has_value());     // not hex
    CHECK(!xq::parse_hex(lower.substr(0, 63) + "\xC3").has_value());
}
