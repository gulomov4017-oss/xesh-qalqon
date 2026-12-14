// check.h — a tiny test harness (no external framework).
//
//   XQ_TEST(name) { CHECK(x); CHECK_EQ(actual, expected); REQUIRE(y); }
//
// CHECK and CHECK_EQ record a failure and keep going, so one run shows every
// broken expectation. REQUIRE stops the current test (use it when continuing
// would read invalid data). Unlike assert(), none of this is disabled by
// NDEBUG.
//
// CHECK_EQ evaluates its arguments again to print them on failure, so pass
// plain values, not calls with side effects.
#ifndef XQ_TESTS_CHECK_H
#define XQ_TESTS_CHECK_H

#include <string>
#include <string_view>
#include <type_traits>

#include "xq/digest.h"
#include "xq/signature_db.h"
#include "xq/signature_table.h"

namespace xqtest {

using TestFn = void (*)();

bool register_test(const char* name, TestFn fn);
void report_failure(const char* file, int line, const std::string& message);

struct Abort {};  // thrown by REQUIRE, caught by the runner

inline std::string show(const xq::Digest& d) { return xq::to_hex(d); }
inline std::string show(const std::string& s) { return '"' + s + '"'; }
inline std::string show(std::string_view s) { return show(std::string(s)); }
inline std::string show(const char* s) { return show(std::string(s)); }
inline std::string show(bool b) { return b ? "true" : "false"; }
inline std::string show(xq::DbError e) { return xq::to_string(e); }
inline std::string show(xq::InsertResult r) {
    switch (r) {
        case xq::InsertResult::Inserted: return "Inserted";
        case xq::InsertResult::Duplicate: return "Duplicate";
        case xq::InsertResult::Full: return "Full";
    }
    return "?";
}
template <typename T>
std::string show(const T& value) {
    if constexpr (std::is_arithmetic_v<T>) {
        return std::to_string(value);
    } else {
        return "<value>";
    }
}

}  // namespace xqtest

#define XQ_TEST(name)                                                                   \
    static void name();                                                                 \
    [[maybe_unused]] static const bool name##_registered = ::xqtest::register_test(#name, &name); \
    static void name()

#define CHECK(cond)                                                                \
    do {                                                                           \
        if (!(cond)) ::xqtest::report_failure(__FILE__, __LINE__, "CHECK(" #cond ")"); \
    } while (false)

#define CHECK_EQ(actual, expected)                                                         \
    do {                                                                                   \
        if (!((actual) == (expected))) {                                                   \
            ::xqtest::report_failure(__FILE__, __LINE__,                                   \
                                     std::string("CHECK_EQ(" #actual ", " #expected ")") + \
                                         "\n        actual:   " + ::xqtest::show(actual) + \
                                         "\n        expected: " + ::xqtest::show(expected)); \
        }                                                                                  \
    } while (false)

#define REQUIRE(cond)                                                                 \
    do {                                                                              \
        if (!(cond)) {                                                                \
            ::xqtest::report_failure(__FILE__, __LINE__, "REQUIRE(" #cond ")");       \
            throw ::xqtest::Abort{};                                                  \
        }                                                                             \
    } while (false)

#endif  // XQ_TESTS_CHECK_H
