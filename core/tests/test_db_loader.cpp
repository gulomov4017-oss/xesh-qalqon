// test_db_loader.cpp — signatures.bin v1 loader: valid files load, every kind
// of broken file is rejected with the right error, and random corruption
// never crashes (these tests run under AddressSanitizer + UBSan).
#include <algorithm>
#include <iterator>
#include <set>
#include <string>
#include <vector>

#include "check.h"
#include "support/db_writer.h"
#include "support/rng.h"
#include "xq/signature_db.h"

using xq::DbError;
using xq::SignatureDb;
using xqtest::DbEntry;
using xqtest::DbSpec;
using xqtest::SplitMix64;
using namespace xq::dbformat;

namespace {

const std::vector<std::string> kFamilies = {"AgentTesla", "Mirai", "RedLineStealer", "Lökibot", "Троян"};

DbSpec make_spec(std::size_t entries, std::uint64_t seed) {
    SplitMix64 rng(seed);
    DbSpec spec;
    std::set<xq::Digest> seen;
    while (spec.entries.size() < entries) {
        DbEntry e;
        e.digest = rng.digest();
        if (!seen.insert(e.digest).second) continue;
        const std::uint64_t pick = rng.below(kFamilies.size() + 1);
        e.family = pick < kFamilies.size() ? kFamilies[pick] : "";  // some unknown
        e.first_seen_day = static_cast<std::uint16_t>(18000 + rng.below(3000));
        spec.entries.push_back(e);
    }
    return spec;
}

DbError load_error(const std::vector<std::uint8_t>& file) {
    return SignatureDb::load(file.data(), file.size()).error;
}

std::size_t records_at(const std::vector<std::uint8_t>& file) {
    return kHeaderSize + xqtest::get_u32(file, kOffEntryCount) * xq::kDigestSize;
}

std::size_t offsets_at(const std::vector<std::uint8_t>& file) {
    return records_at(file) + xqtest::get_u32(file, kOffEntryCount) * kRecordSize;
}

// When a load succeeds, the database must be internally consistent.
void check_invariants(const SignatureDb& db) {
    CHECK_EQ(db.table().size(), static_cast<std::size_t>(db.info().entry_count));
    CHECK_EQ(db.family_count(), static_cast<std::size_t>(db.info().family_count));
    for (std::uint32_t i = 0; i < db.info().entry_count; ++i) {
        CHECK_EQ(db.table().find_index(db.table().key_at(i)), i);
    }
}

}  // namespace

XQ_TEST(db_round_trip) {
    const DbSpec spec = make_spec(50, 1);
    const std::vector<std::uint8_t> file = xqtest::write_db(spec);
    auto result = SignatureDb::load(file.data(), file.size());
    CHECK_EQ(result.error, DbError::Ok);
    REQUIRE(result.db.has_value());
    const SignatureDb& db = *result.db;

    CHECK_EQ(db.info().format_version, 1u);
    CHECK(db.info().is_sample());
    CHECK_EQ(db.info().entry_count, 50u);
    CHECK_EQ(db.info().family_count, static_cast<std::uint32_t>(kFamilies.size()));
    CHECK_EQ(db.info().generated_at, 1700000000u);
    CHECK_EQ(db.info().source, "TEST");
    CHECK_EQ(db.info().integrity, xq::compute_integrity(file.data(), file.size()));

    for (const DbEntry& e : spec.entries) {
        const xq::Match m = db.lookup(e.digest);
        CHECK(m.found);
        CHECK_EQ(m.family, e.family);
        CHECK_EQ(m.first_seen_day, e.first_seen_day);
    }
    CHECK(!db.lookup(SplitMix64(999).digest()).found);
    check_invariants(db);
}

XQ_TEST(db_empty_database_is_valid) {
    DbSpec spec;
    const std::vector<std::uint8_t> file = xqtest::write_db(spec);
    CHECK_EQ(file.size(), kHeaderSize + 4);  // header + one string offset
    auto result = SignatureDb::load(file.data(), file.size());
    CHECK_EQ(result.error, DbError::Ok);
    REQUIRE(result.db.has_value());
    CHECK_EQ(result.db->table().size(), 0u);
    CHECK(!result.db->lookup(SplitMix64(1).digest()).found);
}

XQ_TEST(db_null_and_tiny_inputs) {
    CHECK_EQ(SignatureDb::load(nullptr, 0).error, DbError::TooSmall);
    CHECK_EQ(SignatureDb::load(nullptr, 1000).error, DbError::TooSmall);
    const std::uint8_t one = 0;
    CHECK_EQ(SignatureDb::load(&one, 1).error, DbError::TooSmall);
}

// A download cut off at ANY byte must be rejected.
XQ_TEST(db_rejects_every_truncation) {
    const std::vector<std::uint8_t> file = xqtest::write_db(make_spec(10, 2));
    for (std::size_t length = 0; length < file.size(); ++length) {
        const std::vector<std::uint8_t> cut(file.begin(), file.begin() + static_cast<std::ptrdiff_t>(length));
        const DbError error = load_error(cut);
        CHECK(error != DbError::Ok);
        if (length < kHeaderSize) CHECK_EQ(error, DbError::TooSmall);
        else CHECK_EQ(error, DbError::SizeMismatch);
    }
}

XQ_TEST(db_rejects_trailing_bytes) {
    std::vector<std::uint8_t> file = xqtest::write_db(make_spec(10, 3));
    file.push_back(0);
    CHECK_EQ(load_error(file), DbError::SizeMismatch);
}

XQ_TEST(db_rejects_bad_header_fields) {
    const std::vector<std::uint8_t> good = xqtest::write_db(make_spec(10, 4));

    std::vector<std::uint8_t> file = good;
    file[0] = 'Y';
    CHECK_EQ(load_error(file), DbError::BadMagic);

    file = good;
    xqtest::put_u16(file, kOffVersion, 2);
    CHECK_EQ(load_error(file), DbError::UnsupportedVersion);

    file = good;
    xqtest::put_u16(file, kOffFlags, 0x8001);
    CHECK_EQ(load_error(file), DbError::UnknownFlags);

    file = good;
    std::fill(file.begin() + kOffSource, file.begin() + kOffSource + kSourceSize, std::uint8_t{0});
    CHECK_EQ(load_error(file), DbError::BadSource);  // empty

    file = good;
    file[kOffSource + 1] = 0x07;  // control character
    CHECK_EQ(load_error(file), DbError::BadSource);

    file = good;
    file[kOffSource + 20] = 'X';  // text after the NUL padding started
    CHECK_EQ(load_error(file), DbError::BadSource);
}

// The header lies about its size: must fail BEFORE allocating anything.
// (Under ASan an attempt to allocate ~137 GB would abort the test run.)
XQ_TEST(db_rejects_huge_counts_without_allocating) {
    const std::vector<std::uint8_t> good = xqtest::write_db(make_spec(10, 5));

    std::vector<std::uint8_t> file = good;
    xqtest::put_u32(file, kOffEntryCount, 0xFFFFFFFFu);
    CHECK_EQ(load_error(file), DbError::TooManyEntries);

    file = good;
    xqtest::put_u32(file, kOffEntryCount, 0xFFFFFFFEu);
    CHECK_EQ(load_error(file), DbError::SizeMismatch);

    file = good;
    xqtest::put_u32(file, kOffFamilyCount, 0x10000);
    CHECK_EQ(load_error(file), DbError::TooManyFamilies);

    file = good;
    xqtest::put_u32(file, kOffStringsSize, 0xFFFFFFFFu);  // more than 64 bytes per name
    CHECK_EQ(load_error(file), DbError::BadStringTable);
}

// The SHA-256 seal covers the header (except itself) and the whole body.
XQ_TEST(db_detects_tampering) {
    const std::vector<std::uint8_t> good = xqtest::write_db(make_spec(20, 6));
    for (std::size_t offset : {kOffGeneratedAt, kOffSource + 2, kOffIntegrity + 5, kHeaderSize + 3,
                               records_at(good) + 1, good.size() - 1}) {
        std::vector<std::uint8_t> file = good;
        file[offset] ^= 0x01;
        CHECK_EQ(load_error(file), DbError::IntegrityMismatch);
    }
}

// The following corruptions are resealed, i.e. a "valid-looking" file built
// by someone who knows the format: the body checks must still catch them.
XQ_TEST(db_rejects_unsorted_or_duplicate_digests) {
    const std::vector<std::uint8_t> good = xqtest::write_db(make_spec(20, 7));
    const std::size_t d1 = kHeaderSize + 1 * xq::kDigestSize;
    const std::size_t d2 = kHeaderSize + 2 * xq::kDigestSize;

    std::vector<std::uint8_t> file = good;
    std::swap_ranges(file.begin() + static_cast<std::ptrdiff_t>(d1),
                     file.begin() + static_cast<std::ptrdiff_t>(d1 + xq::kDigestSize),
                     file.begin() + static_cast<std::ptrdiff_t>(d2));
    xqtest::reseal(file);
    CHECK_EQ(load_error(file), DbError::NotSorted);

    file = good;
    std::copy(file.begin() + static_cast<std::ptrdiff_t>(d1), file.begin() + static_cast<std::ptrdiff_t>(d2),
              file.begin() + static_cast<std::ptrdiff_t>(d2));  // duplicate
    xqtest::reseal(file);
    CHECK_EQ(load_error(file), DbError::NotSorted);
}

XQ_TEST(db_rejects_family_id_out_of_range) {
    const std::vector<std::uint8_t> good = xqtest::write_db(make_spec(20, 8));
    const auto families = static_cast<std::uint16_t>(xqtest::get_u32(good, kOffFamilyCount));

    std::vector<std::uint8_t> file = good;
    xqtest::put_u16(file, records_at(file), families);  // one past the last id
    xqtest::reseal(file);
    CHECK_EQ(load_error(file), DbError::BadRecord);

    file = good;
    xqtest::put_u16(file, records_at(file), xq::kUnknownFamily);  // "unknown" is allowed
    xqtest::reseal(file);
    CHECK_EQ(load_error(file), DbError::Ok);
}

XQ_TEST(db_rejects_broken_string_table) {
    const std::vector<std::uint8_t> good = xqtest::write_db(make_spec(20, 9));
    const std::size_t offsets = offsets_at(good);
    const std::uint32_t families = xqtest::get_u32(good, kOffFamilyCount);
    REQUIRE(families >= 3);

    std::vector<std::uint8_t> file = good;
    xqtest::put_u32(file, offsets, 1);  // must start at 0
    xqtest::reseal(file);
    CHECK_EQ(load_error(file), DbError::BadStringTable);

    file = good;
    xqtest::put_u32(file, offsets + 2 * 4, 0);  // goes backwards
    xqtest::reseal(file);
    CHECK_EQ(load_error(file), DbError::BadStringTable);

    file = good;
    xqtest::put_u32(file, offsets + families * 4, 1);  // last offset != strings_size
    xqtest::reseal(file);
    CHECK_EQ(load_error(file), DbError::BadStringTable);

    file = good;
    xqtest::put_u32(file, offsets + 4, 0);  // first name empty
    xqtest::reseal(file);
    CHECK_EQ(load_error(file), DbError::BadFamilyName);
}

// Family names are untrusted text shown in the UI.
XQ_TEST(db_family_names_must_be_safe_utf8) {
    const std::vector<std::string> bad_names = {
        std::string("Bad\x01Name"),     // C0 control
        std::string("Bad\x7FName"),     // DEL
        std::string("Bad\xC2\x85Name"), // C1 control (NEL)
        std::string("\xC0\xAF"),        // overlong '/'
        std::string("\xED\xA0\x80"),    // UTF-16 surrogate
        std::string("\xE2\x82"),        // truncated sequence
        std::string("\xF4\x90\x80\x80"),// above U+10FFFF
        std::string("\xFF"),            // never valid in UTF-8
        std::string("\x80"),            // lone continuation byte
        std::string("exe\xE2\x80\xAEtxt"),  // U+202E right-to-left override (spoofing)
        std::string("a\xE2\x80\x8B" "b"),   // U+200B zero-width space
        std::string("\xEF\xBB\xBF" "BOM"),  // U+FEFF
        std::string(65, 'A'),           // longer than 64 bytes
    };
    for (const std::string& name : bad_names) {
        DbSpec spec = make_spec(3, 10);
        spec.entries[0].family = name;
        CHECK_EQ(load_error(xqtest::write_db(spec)), DbError::BadFamilyName);
    }

    DbSpec spec = make_spec(3, 10);
    spec.entries[0].family = std::string(64, 'A');  // exactly the limit
    spec.entries[1].family = "Lökibot";             // 2-byte UTF-8
    spec.entries[2].family = "家族\xF0\x9F\x90\x9B";  // 3- and 4-byte UTF-8
    CHECK_EQ(load_error(xqtest::write_db(spec)), DbError::Ok);
}

XQ_TEST(db_presize_and_incremental_give_same_result) {
    const DbSpec spec = make_spec(5000, 11);
    const std::vector<std::uint8_t> file = xqtest::write_db(spec);
    auto presized = SignatureDb::load(file.data(), file.size(), xq::LoadOptions{true});
    auto grown = SignatureDb::load(file.data(), file.size(), xq::LoadOptions{false});
    REQUIRE(presized.db.has_value() && grown.db.has_value());
    CHECK_EQ(presized.db->table().rehash_count(), 0u);
    CHECK(grown.db->table().rehash_count() > 0);
    for (const DbEntry& e : spec.entries) {
        const xq::Match a = presized.db->lookup(e.digest);
        const xq::Match b = grown.db->lookup(e.digest);
        CHECK(a.found && b.found);
        CHECK_EQ(a.family, b.family);
    }
}

// The loaded database copies what it needs: the input buffer can go away.
XQ_TEST(db_does_not_keep_pointers_into_input) {
    const DbSpec spec = make_spec(30, 12);
    std::vector<std::uint8_t> file = xqtest::write_db(spec);
    auto result = SignatureDb::load(file.data(), file.size());
    REQUIRE(result.db.has_value());
    std::fill(file.begin(), file.end(), std::uint8_t{0xAA});
    file.clear();
    file.shrink_to_fit();  // ASan would report any later read of the old buffer
    for (const DbEntry& e : spec.entries) {
        const xq::Match m = result.db->lookup(e.digest);
        CHECK(m.found);
        CHECK_EQ(m.family, e.family);
    }
}

// "Fuzz-ish": thousands of random corruptions of a valid file, half of them
// resealed. The loader may accept or reject, but must never crash, read out
// of bounds or hit undefined behaviour — ASan/UBSan check that — and an
// accepted file must be consistent.
XQ_TEST(db_random_mutations_never_crash) {
    const std::vector<std::uint8_t> good = xqtest::write_db(make_spec(40, 13));
    SplitMix64 rng(14);
    int accepted = 0;
    const std::uint32_t interesting[] = {0, 1, 2, 0x7F, 0x80, 0xFF, 0xFFFF, 0x10000, 0x7FFFFFFF, 0x80000000u,
                                         0xFFFFFFFEu, 0xFFFFFFFFu, 40, 41, 39};
    for (int iteration = 0; iteration < 20000; ++iteration) {
        std::vector<std::uint8_t> file = good;
        const std::uint64_t mutations = 1 + rng.below(4);
        for (std::uint64_t m = 0; m < mutations && !file.empty(); ++m) {
            const auto at = static_cast<std::size_t>(rng.below(file.size()));
            switch (rng.below(6)) {
                case 0: file[at] = static_cast<std::uint8_t>(file[at] ^ (1u << rng.below(8))); break;
                case 1: file[at] = rng.byte(); break;
                case 2: file.resize(at); break;
                case 3: file.insert(file.begin() + static_cast<std::ptrdiff_t>(at), rng.byte()); break;
                case 4: file.erase(file.begin() + static_cast<std::ptrdiff_t>(at)); break;
                default:
                    if (at + 4 <= file.size()) {
                        xqtest::put_u32(file, at, interesting[rng.below(std::size(interesting))]);
                    }
                    break;
            }
        }
        if (rng.below(2) == 0) xqtest::reseal(file);
        auto result = SignatureDb::load(file.data(), file.size());
        if (result.error == DbError::Ok) {
            ++accepted;
            REQUIRE(result.db.has_value());
            check_invariants(*result.db);
        } else {
            CHECK(!result.db.has_value());
        }
    }
    CHECK(accepted < 20000);  // most corruptions must be caught
}

XQ_TEST(db_random_garbage_never_crashes) {
    SplitMix64 rng(15);
    for (int iteration = 0; iteration < 5000; ++iteration) {
        std::vector<std::uint8_t> file(static_cast<std::size_t>(rng.below(400)));
        for (std::uint8_t& b : file) b = rng.byte();
        if (file.size() >= kHeaderSize && rng.below(2) == 0) {  // get past the first checks
            std::copy(kMagic.begin(), kMagic.end(), file.begin());
            xqtest::put_u16(file, kOffVersion, kVersion);
            xqtest::put_u16(file, kOffFlags, 0);
        }
        const DbError error = load_error(file);
        CHECK(error != DbError::Ok);
    }
}

XQ_TEST(db_error_names_are_stable) {
    CHECK_EQ(std::string(xq::to_string(DbError::Ok)), "ok");
    CHECK_EQ(std::string(xq::to_string(DbError::IntegrityMismatch)), "integrity_mismatch");
    CHECK_EQ(std::string(xq::to_string(DbError::BadFamilyName)), "bad_family_name");
}
