# core/Makefile — the C++ engine.
#
#   make test        build and run all native tests under AddressSanitizer + UBSan
#   make crosscheck  compare xq::Sha256 with coreutils sha256sum on random files
#   make mutants     plant deliberate bugs and check that the tests catch each one
#   make bench       -O3 benchmark, no sanitizers (BENCH_ARGS=<entries> to change n)
#   make xqsum       sha256sum-compatible tool built on xq::Sha256
#   make clean

CXX      ?= g++
BUILD    := build

STD      := -std=c++17
WARNINGS := -Wall -Wextra -pedantic -Werror -Wshadow -Wconversion -Wsign-conversion -Wold-style-cast
INCLUDES := -Iinclude
# -fno-sanitize-recover=all: the first UBSan finding aborts the run with a
# non-zero exit code (by default UBSan only prints and carries on, and CI
# would not notice).
SANITIZE := -fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer

# _GLIBCXX_ASSERTIONS: bounds checks in std::vector::operator[] etc.
DEBUG_FLAGS   := $(STD) $(WARNINGS) $(INCLUDES) -g -O1 $(SANITIZE) -D_GLIBCXX_ASSERTIONS
RELEASE_FLAGS := $(STD) $(WARNINGS) $(INCLUDES) -O3 -DNDEBUG

CORE_SRC := $(wildcard src/*.cpp)
CORE_HDR := $(wildcard include/xq/*.h)
TEST_SRC := $(wildcard tests/*.cpp) $(wildcard tests/support/*.cpp)
TEST_HDR := $(wildcard tests/*.h) $(wildcard tests/support/*.h)

BENCH_ARGS ?=

export ASAN_OPTIONS  := detect_leaks=1:detect_stack_use_after_return=1:strict_string_checks=1
export UBSAN_OPTIONS := print_stacktrace=1:halt_on_error=1

.PHONY: all test crosscheck mutants bench xqsum clean

all: test

$(BUILD):
	mkdir -p $(BUILD)

$(BUILD)/tests: $(CORE_SRC) $(CORE_HDR) $(TEST_SRC) $(TEST_HDR) | $(BUILD)
	$(CXX) $(DEBUG_FLAGS) -Itests $(CORE_SRC) $(TEST_SRC) -o $@

test: $(BUILD)/tests
	./$(BUILD)/tests

# The sanitizer build: crosscheck also runs our code under ASan/UBSan on
# multi-megabyte real files.
$(BUILD)/xqsum: tools/xqsum.cpp $(CORE_SRC) $(CORE_HDR) | $(BUILD)
	$(CXX) $(DEBUG_FLAGS) tools/xqsum.cpp $(CORE_SRC) -o $@

xqsum: $(BUILD)/xqsum

crosscheck: $(BUILD)/xqsum
	bash tests/crosscheck.sh $(abspath $(BUILD)/xqsum) $(abspath $(BUILD)/crosscheck)

# Same flags as the real test build, so warnings that guard against a bug
# (-Wconversion, -Werror) count as catching it.
mutants:
	MUTANT_FLAGS="$(DEBUG_FLAGS)" bash tests/mutants.sh $(abspath .) $(abspath $(BUILD)/mutants)

$(BUILD)/bench: bench/bench.cpp tests/support/db_writer.cpp $(CORE_SRC) $(CORE_HDR) $(TEST_HDR) | $(BUILD)
	$(CXX) $(RELEASE_FLAGS) -Itests bench/bench.cpp tests/support/db_writer.cpp $(CORE_SRC) -o $@

bench: $(BUILD)/bench
	./$(BUILD)/bench $(BENCH_ARGS)

clean:
	rm -rf $(BUILD)
