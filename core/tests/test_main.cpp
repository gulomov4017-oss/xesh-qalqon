// test_main.cpp — runs every XQ_TEST. Usage: tests [substring-filter]
#include <cstring>
#include <exception>
#include <iostream>
#include <vector>

#include "check.h"

namespace xqtest {
namespace {

struct TestCase {
    const char* name;
    TestFn fn;
};

// Function-local static: safe to use from other files' static initializers.
std::vector<TestCase>& registry() {
    static std::vector<TestCase> tests;
    return tests;
}

int g_failures = 0;

}  // namespace

bool register_test(const char* name, TestFn fn) {
    registry().push_back({name, fn});
    return true;
}

void report_failure(const char* file, int line, const std::string& message) {
    ++g_failures;
    std::cout << "    " << file << ':' << line << ": " << message << '\n';
}

}  // namespace xqtest

int main(int argc, char** argv) {
    using namespace xqtest;
    const char* filter = argc > 1 ? argv[1] : nullptr;
    int ran = 0;
    int failed = 0;
    for (const TestCase& test : registry()) {
        if (filter != nullptr && std::strstr(test.name, filter) == nullptr) {
            continue;
        }
        const int failures_before = g_failures;
        try {
            test.fn();
        } catch (const Abort&) {
            // REQUIRE already reported the failure.
        } catch (const std::exception& e) {
            report_failure("<exception>", 0, e.what());
        }
        ++ran;
        const bool passed = g_failures == failures_before;
        if (!passed) ++failed;
        std::cout << (passed ? "[PASS] " : "[FAIL] ") << test.name << std::endl;
    }
    std::cout << '\n' << (ran - failed) << '/' << ran << " tests passed\n";
    return (ran > 0 && failed == 0) ? 0 : 1;
}
