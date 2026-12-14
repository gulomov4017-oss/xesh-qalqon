// xqdbcheck — loads a signatures.bin file with the real C++ loader (the same
// code the browser runs as WebAssembly) and prints what it found as JSON.
//
// It is the second, independent check of every database before it can be
// published: the Python builder reads its own output back, then this tool
// loads it the way the site will. Exit code 0 only if the load succeeds and
// every --expect-found digest is in the database.
//
//   xqdbcheck FILE [--expect-found HEX]... [--expect-missing HEX]...
//
// Output (one JSON object on stdout):
//   {"ok":true,"error":"ok","bytes":...,"sha256":"...","format_version":1,
//    "flags":1,"sample":true,"entries":...,"families":...,"generated_at":...,
//    "source":"SAMPLE","integrity":"...","load_ms":...,
//    "table":{"buckets":...,"load_factor":...,"longest_chain":...,
//             "average_probes":...,"empty_buckets":...,"memory_bytes":...},
//    "expectations":[{"digest":"...","expected":"found","ok":true}]}
// or {"ok":false,"error":"integrity_mismatch","bytes":...,"sha256":"..."}.
#include <chrono>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "xq/sha256.h"
#include "xq/signature_db.h"

namespace {

constexpr std::size_t kMaxFileBytes = std::size_t{1} << 30;  // 1 GiB: far above any real database

struct Expectation {
    std::string hex;
    bool want_found;
};

bool read_file(const char* path, std::vector<std::uint8_t>& out) {
    std::FILE* file = std::fopen(path, "rb");
    if (file == nullptr) return false;
    std::vector<std::uint8_t> chunk(1u << 20);
    bool ok = true;
    for (;;) {
        const std::size_t got = std::fread(chunk.data(), 1, chunk.size(), file);
        if (out.size() + got > kMaxFileBytes) {
            ok = false;
            break;
        }
        out.insert(out.end(), chunk.begin(), chunk.begin() + static_cast<std::ptrdiff_t>(got));
        if (got < chunk.size()) {
            ok = std::ferror(file) == 0;
            break;
        }
    }
    std::fclose(file);
    return ok;
}

// The loader only accepts printable ASCII for `source`, but escape anyway:
// this output is parsed by CI scripts.
std::string json_string(const std::string& text) {
    std::string out = "\"";
    for (const char c : text) {
        const auto byte = static_cast<unsigned char>(c);
        if (c == '"' || c == '\\') {
            out += '\\';
            out += c;
        } else if (byte < 0x20 || byte > 0x7E) {
            char buffer[8];
            std::snprintf(buffer, sizeof buffer, "\\u%04x", static_cast<unsigned>(byte));
            out += buffer;
        } else {
            out += c;
        }
    }
    return out + "\"";
}

int usage() {
    std::fprintf(stderr, "usage: xqdbcheck FILE [--expect-found HEX]... [--expect-missing HEX]...\n");
    return 2;
}

}  // namespace

int main(int argc, char** argv) {
    if (argc < 2) return usage();
    const char* path = argv[1];
    std::vector<Expectation> expectations;
    for (int i = 2; i < argc; ++i) {
        const bool found = std::strcmp(argv[i], "--expect-found") == 0;
        const bool missing = std::strcmp(argv[i], "--expect-missing") == 0;
        if ((!found && !missing) || i + 1 >= argc) return usage();
        expectations.push_back({argv[++i], found});
    }

    std::vector<std::uint8_t> data;
    if (!read_file(path, data)) {
        std::fprintf(stderr, "xqdbcheck: %s: cannot read (or larger than 1 GiB)\n", path);
        return 2;
    }
    xq::Sha256 file_hash;
    file_hash.update(data.data(), data.size());
    const std::string file_sha = xq::to_hex(file_hash.final());

    const auto start = std::chrono::steady_clock::now();
    xq::DbLoadResult result = xq::SignatureDb::load(data.data(), data.size());
    const double load_ms =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();

    std::printf("{\"ok\":%s,\"error\":%s,\"bytes\":%zu,\"sha256\":\"%s\"",
                result.error == xq::DbError::Ok ? "true" : "false",
                json_string(xq::to_string(result.error)).c_str(), data.size(), file_sha.c_str());
    if (!result.db) {
        std::printf("}\n");
        return 1;
    }

    const xq::SignatureDb& db = *result.db;
    const xq::DbInfo& info = db.info();
    const xq::TableStats stats = db.table().stats();
    std::printf(",\"format_version\":%u,\"flags\":%u,\"sample\":%s,\"entries\":%u,\"families\":%u,"
                "\"generated_at\":%llu,\"source\":%s,\"integrity\":\"%s\",\"load_ms\":%.3f",
                unsigned{info.format_version}, unsigned{info.flags}, info.is_sample() ? "true" : "false",
                info.entry_count, info.family_count, static_cast<unsigned long long>(info.generated_at),
                json_string(info.source).c_str(), xq::to_hex(info.integrity).c_str(), load_ms);
    std::printf(",\"table\":{\"buckets\":%zu,\"load_factor\":%.6f,\"longest_chain\":%zu,"
                "\"average_probes\":%.6f,\"empty_buckets\":%zu,\"memory_bytes\":%zu}",
                stats.buckets, stats.load_factor, stats.longest_chain, stats.average_probes,
                stats.empty_buckets, stats.memory_bytes);

    bool all_met = true;
    std::printf(",\"expectations\":[");
    for (std::size_t i = 0; i < expectations.size(); ++i) {
        const Expectation& e = expectations[i];
        const std::optional<xq::Digest> digest = xq::parse_hex(e.hex);
        const bool met = digest.has_value() && db.lookup(*digest).found == e.want_found;
        all_met = all_met && met;
        std::printf("%s{\"digest\":%s,\"expected\":\"%s\",\"ok\":%s}", i == 0 ? "" : ",",
                    json_string(e.hex).c_str(), e.want_found ? "found" : "missing", met ? "true" : "false");
    }
    std::printf("]}\n");
    return all_met ? 0 : 1;
}
