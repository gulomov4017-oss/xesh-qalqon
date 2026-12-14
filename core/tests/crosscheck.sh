#!/usr/bin/env bash
# crosscheck.sh — compares xq::Sha256 (through xqsum) with coreutils sha256sum,
# an independent implementation, on random files. Sizes cover every length
# around the 64-byte block boundary and around the 4 MiB chunk boundary.
#
#   crosscheck.sh /abs/path/to/xqsum /abs/path/to/workdir
set -euo pipefail

xqsum=${1:?usage: crosscheck.sh XQSUM WORKDIR}
work=${2:?usage: crosscheck.sh XQSUM WORKDIR}

rm -rf "$work"
mkdir -p "$work/files"

sizes=($(seq 0 200) 1000 4095 4096 4097 65535 65536 65537 1048576
       4194303 4194304 4194305 8388608 8388609 12582919)
for size in "${sizes[@]}"; do
    head -c "$size" /dev/urandom > "$work/files/f_$size"
done

cd "$work/files"
"$xqsum" f_* > "$work/xqsum.txt"
sha256sum f_* > "$work/sha256sum.txt"
if ! diff -u "$work/sha256sum.txt" "$work/xqsum.txt"; then
    echo "crosscheck: FAILED — xqsum and sha256sum disagree" >&2
    exit 1
fi

# Standard input path too.
if [ "$("$xqsum" < f_12582919 | cut -d' ' -f1)" != "$(sha256sum < f_12582919 | cut -d' ' -f1)" ]; then
    echo "crosscheck: FAILED on standard input" >&2
    exit 1
fi

echo "crosscheck: ${#sizes[@]} random files + stdin — xqsum == sha256sum"
rm -rf "$work"
