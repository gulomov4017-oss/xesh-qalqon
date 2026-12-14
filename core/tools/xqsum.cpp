// xqsum — prints SHA-256 digests in the same format as coreutils `sha256sum`,
// computed by xq::Sha256. Exists so our implementation can be cross-checked
// against an independent one on real files (see tests/crosscheck.sh).
//
//   xqsum FILE...      hash files
//   xqsum              hash standard input (also "-")
#include <cstdio>
#include <cstring>
#include <vector>

#include "xq/sha256.h"

namespace {

constexpr std::size_t kChunkSize = 4u << 20;  // 4 MiB, the same chunk size the web worker uses

bool hash_stream(std::FILE* stream, const char* name, std::vector<std::uint8_t>& buffer) {
    xq::Sha256 hasher;
    for (;;) {
        const std::size_t got = std::fread(buffer.data(), 1, buffer.size(), stream);
        hasher.update(buffer.data(), got);
        if (got < buffer.size()) break;
    }
    if (std::ferror(stream)) {
        std::fprintf(stderr, "xqsum: %s: read error\n", name);
        return false;
    }
    std::printf("%s  %s\n", xq::to_hex(hasher.final()).c_str(), name);
    return true;
}

}  // namespace

int main(int argc, char** argv) {
    std::vector<std::uint8_t> buffer(kChunkSize);
    if (argc < 2) {
        return hash_stream(stdin, "-", buffer) ? 0 : 1;
    }
    int status = 0;
    for (int i = 1; i < argc; ++i) {
        if (std::strcmp(argv[i], "-") == 0) {
            if (!hash_stream(stdin, "-", buffer)) status = 1;
            continue;
        }
        std::FILE* file = std::fopen(argv[i], "rb");
        if (file == nullptr) {
            std::fprintf(stderr, "xqsum: %s: cannot open\n", argv[i]);
            status = 1;
            continue;
        }
        if (!hash_stream(file, argv[i], buffer)) status = 1;
        std::fclose(file);
    }
    return status;
}
