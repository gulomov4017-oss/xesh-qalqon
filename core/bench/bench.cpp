// bench.cpp — performance of the C++ core, measured natively with -O3 and no
// sanitizers. Browser (WASM) numbers are measured separately in phase 2.
//
//   bench [entries]     default: 1,200,000 entries (~ the size of MalwareBazaar)
//
// Sections:
//   1. SHA-256 throughput for several chunk sizes
//   2. Database: build, load (presized vs. growing), memory, table statistics
//   3. Lookups: SignatureTable vs. binary search vs. std::unordered_map
//   4. Experiment: bucket counts 992 / 997 / 1000 / 1024 with digest keys vs.
//      the polynomial h*31+c over the same keys as hex text (XeshJadval)
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include "support/db_writer.h"
#include "support/rng.h"
#include "xq/sha256.h"
#include "xq/signature_db.h"
#include "xq/signature_table.h"

namespace {

using Clock = std::chrono::steady_clock;
using xqtest::SplitMix64;

volatile std::uint64_t g_sink = 0;  // keeps the optimiser from deleting measured work

template <typename F>
double seconds(F&& work) {
    const auto start = Clock::now();
    work();
    return std::chrono::duration<double>(Clock::now() - start).count();
}

template <typename F>
double best_of(int runs, F&& work) {
    double best = 1e300;
    for (int i = 0; i < runs; ++i) best = std::min(best, seconds(work));
    return best;
}

double mb(std::size_t bytes) { return static_cast<double>(bytes) / 1e6; }

// ---------------------------------------------------------------------------
void bench_sha256() {
    std::printf("## 1. SHA-256 throughput (xq::Sha256, one core)\n\n");
    const std::size_t total = 256u << 20;  // 256 MiB of pseudo-random bytes
    std::vector<std::uint8_t> data(total);
    SplitMix64 rng(1);
    for (std::size_t i = 0; i < total; i += 8) {
        std::uint64_t w = rng.next();
        for (std::size_t k = 0; k < 8; ++k, w >>= 8) data[i + k] = static_cast<std::uint8_t>(w);
    }
    std::printf("| Chunk size | Time (256 MiB) | Throughput |\n|---:|---:|---:|\n");
    for (std::size_t chunk : {std::size_t{64} << 10, std::size_t{1} << 20, std::size_t{4} << 20,
                              std::size_t{16} << 20}) {
        const double t = best_of(3, [&] {
            xq::Sha256 hasher;
            for (std::size_t at = 0; at < total; at += chunk) {
                hasher.update(data.data() + at, std::min(chunk, total - at));
            }
            g_sink = g_sink + hasher.final().bytes[0];
        });
        std::printf("| %zu KiB | %.3f s | **%.0f MB/s** |\n", chunk >> 10, t, mb(total) / t);
    }
    std::printf("\n");
}

// ---------------------------------------------------------------------------
struct Workload {
    std::vector<std::uint8_t> file;
    std::vector<xq::Digest> sorted_keys;
    std::vector<xq::Digest> hits;    // keys that are in the database, random order
    std::vector<xq::Digest> misses;  // keys that are not
};

Workload make_workload(std::size_t entries) {
    Workload w;
    SplitMix64 rng(42);
    xqtest::DbSpec spec;
    spec.source = "BENCH";
    spec.entries.reserve(entries);
    for (std::size_t i = 0; i < entries; ++i) {
        xqtest::DbEntry e;
        e.digest = rng.digest();
        // ~2,500 families with a long tail, like real signature names.
        const std::uint64_t r = rng.below(1000);
        e.family = r < 50 ? "" : "Family" + std::to_string((r * r) % 2500);
        e.first_seen_day = static_cast<std::uint16_t>(18300 + rng.below(2500));
        spec.entries.push_back(std::move(e));
    }
    w.file = xqtest::write_db(spec);
    for (const auto& e : spec.entries) w.sorted_keys.push_back(e.digest);
    std::sort(w.sorted_keys.begin(), w.sorted_keys.end());

    const std::size_t queries = 2'000'000;
    for (std::size_t i = 0; i < queries; ++i) {
        w.hits.push_back(w.sorted_keys[static_cast<std::size_t>(rng.below(w.sorted_keys.size()))]);
        w.misses.push_back(rng.digest());
    }
    return w;
}

struct First8Hasher {
    std::size_t operator()(const xq::Digest& d) const noexcept {
        return static_cast<std::size_t>(xq::SignatureTable::bucket_key(d));
    }
};

void bench_database(std::size_t entries) {
    std::printf("## 2. Signature database (%zu entries, synthetic)\n\n", entries);
    Workload w;
    const double t_build = seconds([&] { w = make_workload(entries); });
    std::printf("Workload generated in %.1f s (not part of any measurement below).\n\n", t_build);

    const double t_integrity = best_of(3, [&] {
        g_sink = g_sink + xq::compute_integrity(w.file.data(), w.file.size()).bytes[0];
    });

    std::optional<xq::SignatureDb> presized;
    std::optional<xq::SignatureDb> grown;
    const double t_presized = best_of(3, [&] {
        presized = xq::SignatureDb::load(w.file.data(), w.file.size(), xq::LoadOptions{true}).db;
    });
    const double t_grown = best_of(3, [&] {
        grown = xq::SignatureDb::load(w.file.data(), w.file.size(), xq::LoadOptions{false}).db;
    });
    if (!presized || !grown) {
        std::printf("LOAD FAILED\n");
        std::exit(1);
    }

    std::printf("| Measure | Value |\n|---|---:|\n");
    std::printf("| File size | %.1f MB |\n", mb(w.file.size()));
    std::printf("| Integrity check alone (SHA-256 of the file) | %.0f ms |\n", t_integrity * 1e3);
    std::printf("| **Load, presized table** (validate + seal + build) | **%.0f ms** |\n", t_presized * 1e3);
    std::printf("| Load, growing table | %.0f ms (%zu rehashes) |\n", t_grown * 1e3,
                grown->table().rehash_count());

    for (const auto* db : {&*presized, &*grown}) {
        const xq::TableStats s = db->table().stats();
        std::printf("\n**Table statistics — %s:**\n\n", db == &*presized ? "presized" : "growing");
        std::printf("| entries | buckets | load factor | empty buckets | longest chain | avg chain | avg probes | rehashes | memory |\n");
        std::printf("|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n");
        std::printf("| %zu | %zu | %.3f | %.1f%% (e^-a = %.1f%%) | %zu | %.3f | %.3f | %zu | %.1f MB |\n",
                    s.entries, s.buckets, s.load_factor,
                    100.0 * static_cast<double>(s.empty_buckets) / static_cast<double>(s.buckets),
                    100.0 * std::exp(-s.load_factor), s.longest_chain, s.average_chain, s.average_probes,
                    s.rehash_count, mb(s.memory_bytes));
    }
    std::printf("\n");

    // -----------------------------------------------------------------------
    std::printf("## 3. Lookups (%zu hits + %zu misses, random order)\n\n", w.hits.size(), w.misses.size());
    const xq::SignatureTable& table = presized->table();
    auto per_lookup_ns = [&](const std::vector<xq::Digest>& queries, auto&& find) {
        const double t = best_of(3, [&] {
            std::uint64_t found = 0;
            for (const xq::Digest& q : queries) found += find(q) ? 1u : 0u;
            g_sink = g_sink + found;
        });
        return t * 1e9 / static_cast<double>(queries.size());
    };

    auto table_find = [&](const xq::Digest& q) { return table.find_index(q) != xq::SignatureTable::kNoEntry; };
    auto binary_find = [&](const xq::Digest& q) {
        return std::binary_search(w.sorted_keys.begin(), w.sorted_keys.end(), q);
    };

    std::unordered_map<xq::Digest, xq::Record, First8Hasher> stdmap;
    const double t_stdmap_build = seconds([&] {
        stdmap.reserve(w.sorted_keys.size());
        for (const xq::Digest& k : w.sorted_keys) stdmap.emplace(k, xq::Record{});
    });
    auto stdmap_find = [&](const xq::Digest& q) { return stdmap.find(q) != stdmap.end(); };

    std::printf("| Structure | Hit | Miss | Notes |\n|---|---:|---:|---|\n");
    std::printf("| **SignatureTable** (index pool) | **%.0f ns** | **%.0f ns** | built during load |\n",
                per_lookup_ns(w.hits, table_find), per_lookup_ns(w.misses, table_find));
    std::printf("| Binary search, sorted array | %.0f ns | %.0f ns | ~%.0f comparisons |\n",
                per_lookup_ns(w.hits, binary_find), per_lookup_ns(w.misses, binary_find),
                std::ceil(std::log2(static_cast<double>(entries))));
    std::printf("| std::unordered_map (same first-8-bytes hash) | %.0f ns | %.0f ns | build %.0f ms, one node per entry |\n\n",
                per_lookup_ns(w.hits, stdmap_find), per_lookup_ns(w.misses, stdmap_find), t_stdmap_build * 1e3);
}

// ---------------------------------------------------------------------------
// XeshJadval's experiment, repeated with SHA-256 keys. 1000 keys, fixed
// bucket counts, no rehash. Digest bucketing = first 8 bytes % m.
// Polynomial = h*31 + c over the 64-character hex text of the same digest.
void experiment_bucket_counts() {
    std::printf("## 4. Experiment: does a prime bucket count matter for digest keys? (n = 1000)\n\n");
    SplitMix64 rng(7);
    std::vector<xq::Digest> keys(1000);
    for (auto& k : keys) k = rng.digest();

    auto row = [](const char* method, std::uint32_t m, const std::vector<std::uint64_t>& raw) {
        std::vector<std::size_t> lengths(m, 0);
        for (std::uint64_t h : raw) ++lengths[static_cast<std::size_t>(h % m)];
        std::size_t empty = 0, longest = 0;
        double probes = 0;
        for (std::size_t len : lengths) {
            if (len == 0) ++empty;
            longest = std::max(longest, len);
            probes += static_cast<double>(len * (len + 1) / 2);
        }
        std::printf("| %s | %u | %.0f%% | %zu | %.2f |\n", method, m,
                    100.0 * static_cast<double>(empty) / m, longest, probes / static_cast<double>(raw.size()));
    };

    std::vector<std::uint64_t> digest_keys, polynomial_keys;
    for (const auto& k : keys) {
        digest_keys.push_back(xq::SignatureTable::bucket_key(k));
        std::uint64_t h = 0;
        for (char c : xq::to_hex(k)) h = h * 31 + static_cast<unsigned char>(c);
        polynomial_keys.push_back(h);
    }
    std::printf("| Bucketing | Buckets | Empty | Longest chain | Avg probes |\n|---|---:|---:|---:|---:|\n");
    for (std::uint32_t m : {992u, 997u, 1000u, 1024u}) row("digest first 8 bytes", m, digest_keys);
    for (std::uint32_t m : {992u, 997u, 1000u, 1024u}) row("polynomial over hex text", m, polynomial_keys);
    std::printf("\nIdeal random hashing at alpha ~ 1: about 36.8%% empty, avg probes ~ 1.5.\n");
}

}  // namespace

int main(int argc, char** argv) {
    std::size_t entries = 1'200'000;
    if (argc > 1) entries = static_cast<std::size_t>(std::strtoull(argv[1], nullptr, 10));

    std::printf("# XeshQalqon core benchmark\n\nCompiler: %s, -O3, native (no sanitizers)\n\n",
#if defined(__clang__)
                "clang " __clang_version__
#elif defined(__GNUC__)
                "g++ " __VERSION__
#else
                "unknown"
#endif
    );
    bench_sha256();
    bench_database(entries);
    experiment_bucket_counts();
    return g_sink == 0xFFFFFFFFFFFFFFFFull ? 1 : 0;
}
