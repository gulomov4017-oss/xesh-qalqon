#!/usr/bin/env bash
# mutants.sh — proves the tests can actually fail ("mutation testing", by hand).
#
# Each mutant copies the core into a scratch directory, plants ONE deliberate
# bug with sed, rebuilds and runs the tests. A mutant must be "killed": the
# build or the tests must fail. A mutant that survives means a real bug of
# that kind would go unnoticed. (XeshJadval's leak experiment, generalised.)
#
#   mutants.sh /abs/path/to/core /abs/path/to/workdir
set -uo pipefail

core=${1:?usage: mutants.sh CORE_DIR WORKDIR}
work=${2:?usage: mutants.sh CORE_DIR WORKDIR}
cxx=${CXX:-g++}
flags=${MUTANT_FLAGS:?set by core/Makefile: make mutants}

# file | sed expression | what the bug means
mutants=(
  "src/sha256.cpp|s/if (buffered_ > kBlockSize - 8) {/if (buffered_ > kBlockSize - 7) {/|padding: length field may overflow the block"
  "src/sha256.cpp|s/rotr(x, 13)/rotr(x, 12)/|wrong rotation constant in Sigma0"
  "include/xq/sha256.h|s/std::uint64_t total_bytes_ = 0;/std::uint32_t total_bytes_ = 0;/|32-bit length counter (the wasm32 size_t bug)"
  "src/signature_db.cpp|s/if (compute_integrity(data, size) != info_.integrity) return DbError::IntegrityMismatch;//|integrity seal not checked"
  "src/signature_db.cpp|s/kDigestSize) >= 0) {/kDigestSize) > 0) {/|duplicate digests accepted"
  "src/signature_db.cpp|s/if (expected_size != static_cast<std::uint64_t>(size)) return DbError::SizeMismatch;//|sizes not checked against the file"
  "src/signature_db.cpp|s/if (is_unsafe_code_point(cp)) return false;//|bidi/control characters allowed in names"
  "src/signature_table.cpp|s/if (keys_.size() > heads_.size()) {/if (keys_.size() > 2 * heads_.size()) {/|table grows too late (load factor 2.0)"
  "src/signature_table.cpp|s/if (keys_\\[i\\] == key) {/if (keys_[i].bytes[0] == key.bytes[0]) {/|compares only the first byte of the key"
  "src/lab.cpp|s/h = h \\* 31u + /h = h * 37u + /|lab: wrong polynomial multiplier (Aa and BB no longer collide)"
  "src/lab.cpp|s/s.total_comparisons += static_cast<std::uint64_t>(l) \\* (l + 1) \\/ 2;/s.total_comparisons += l;/|lab: comparisons counted as chain length"
  "src/signature_table.cpp|s/++out\\[std::min(length, slots - 1)\\];/if (length < slots) ++out[length];/|histogram: long chains dropped instead of counted in the last slot"
)

rm -rf "$work"
mkdir -p "$work"
killed=0
survived=0
for i in "${!mutants[@]}"; do
  IFS='|' read -r file expr meaning <<< "${mutants[$i]}"
  dir="$work/m$i"
  mkdir -p "$dir"
  cp -r "$core/include" "$core/src" "$core/tests" "$dir/"
  sed -i "$expr" "$dir/$file"
  if cmp -s "$core/$file" "$dir/$file"; then
    echo "ERROR: mutant $i did not change $file — fix the sed expression" >&2
    exit 2
  fi
  # shellcheck disable=SC2086  # MUTANT_FLAGS is a list of flags
  if (cd "$dir" && $cxx $flags -Itests src/*.cpp tests/*.cpp tests/support/*.cpp -o tests_bin 2> build.log \
      && ./tests_bin > run.log 2>&1); then
    echo "SURVIVED  mutant $i: $meaning ($file)"
    survived=$((survived + 1))
  else
    echo "killed    mutant $i: $meaning"
    killed=$((killed + 1))
  fi
done
echo "mutants: $killed killed, $survived survived"
rm -rf "$work"
[ "$survived" -eq 0 ]
