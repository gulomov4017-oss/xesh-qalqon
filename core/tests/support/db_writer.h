// db_writer.h — writes signatures.bin v1 for tests and the benchmark.
//
// The production writer is tools/db (Python). This one exists so C++ tests
// can build valid files and then break them on purpose. It writes exactly
// what it is given — it does not validate names or remove duplicate digests —
// because tests need to produce bad files too.
#ifndef XQ_TESTS_DB_WRITER_H
#define XQ_TESTS_DB_WRITER_H

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "xq/digest.h"
#include "xq/signature_db.h"
#include "xq/signature_table.h"

namespace xqtest {

struct DbEntry {
    xq::Digest digest;
    std::string family;  // "" = unknown family
    std::uint16_t first_seen_day = xq::kUnknownDay;
};

struct DbSpec {
    std::vector<DbEntry> entries;
    std::uint64_t generated_at = 1700000000;  // 2023-11-14T22:13:20Z
    std::string source = "TEST";
    std::uint16_t flags = xq::dbformat::kFlagSample;
};

// Canonical layout (also what tools/db must produce):
//   * entries sorted by digest;
//   * family names deduplicated, sorted byte-wise, id = position in that order;
//   * entries with an empty family get kUnknownFamily.
std::vector<std::uint8_t> write_db(const DbSpec& spec);

// Recomputes the integrity field after a deliberate corruption, so a test can
// reach the checks that run after the seal check.
void reseal(std::vector<std::uint8_t>& file);

void put_u16(std::vector<std::uint8_t>& file, std::size_t offset, std::uint16_t value);
void put_u32(std::vector<std::uint8_t>& file, std::size_t offset, std::uint32_t value);
std::uint32_t get_u32(const std::vector<std::uint8_t>& file, std::size_t offset);

}  // namespace xqtest

#endif  // XQ_TESTS_DB_WRITER_H
