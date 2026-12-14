// JavaScript bindings for the XeshQalqon engine (Emscripten embind).
//
// Kept apart from core/src so the engine itself stays plain, portable C++17
// that the native tests cover. This file only adapts types: every decision
// (hashing, parsing, lookup) is made by the core.
//
// Memory hand-off: JS cannot pass a pointer into WASM memory, so each object
// owns a buffer inside WASM memory and returns a Uint8Array *view* of it.
// JS copies its bytes into the view (one copy, unavoidable) and then calls
// C++ with the length. A view is only valid until WASM memory grows, so the
// TypeScript wrapper asks for a fresh view right before every copy and never
// keeps one.

#include <emscripten.h>
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "xq/digest.h"
#include "xq/sha256.h"
#include "xq/signature_db.h"
#include "xq/signature_table.h"

namespace {

using emscripten::val;

constexpr std::uint32_t kEngineAbiVersion = 1;

// Upper bound for one hashing chunk. The worker uses 4 MiB; anything far
// above that is a caller bug, and refusing it keeps a bad call from asking
// for gigabytes of WASM memory.
constexpr std::uint32_t kMaxChunkBytes = 64u * 1024u * 1024u;

// Returned by bucket lookups for an invalid hex string.
constexpr std::uint32_t kNoBucket = 0xFFFFFFFFu;

// Distinct queries per timing run: 2 x 8 MiB of digests, large enough that
// the probed table entries do not all sit in the CPU cache.
constexpr std::size_t kTimingQueries = std::size_t{1} << 18;

// Deterministic pseudo-random numbers for the timing queries.
class SplitMix64 {
public:
    explicit SplitMix64(std::uint64_t seed) : state_(seed) {}
    std::uint64_t next() {
        state_ += 0x9E3779B97F4A7C15ull;
        std::uint64_t z = state_;
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
        return z ^ (z >> 31);
    }

private:
    std::uint64_t state_;
};

// ---- plain structs mirrored as JS objects (embind value_object) ----------

struct JsDbInfo {
    bool loaded = false;
    std::uint32_t format_version = 0;
    std::uint32_t flags = 0;
    bool sample = false;
    double entry_count = 0;
    double family_count = 0;
    double generated_at = 0;  // Unix seconds, UTC; exact as a double until 2^53
    std::string source;
    std::string integrity;    // hex
};

struct JsTableStats {
    double entries = 0;
    double buckets = 0;
    double empty_buckets = 0;
    double longest_chain = 0;
    double average_chain = 0;
    double load_factor = 0;
    double average_probes = 0;
    double rehash_count = 0;
    double memory_bytes = 0;
};

struct JsMatch {
    bool valid = false;            // false: the input was not 64 hex characters
    bool found = false;
    std::string family;            // "" when unknown
    std::uint32_t first_seen_day = xq::kUnknownDay;  // days since 1970-01-01, 0xFFFF = unknown
};

struct JsLookupTiming {
    double hit_ns = 0;   // average time to find a key that is present
    double miss_ns = 0;  // average time to find that a key is absent
    double iterations = 0;
};

// ---- Hasher ---------------------------------------------------------------

class Hasher {
public:
    // A view of at least `size` writable bytes, or null if size is too large.
    val input_view(std::uint32_t size) {
        if (size > kMaxChunkBytes) {
            return val::null();
        }
        if (input_.size() < size) {
            input_.resize(size);
        }
        return val(emscripten::typed_memory_view(size, input_.data()));
    }

    // Hashes the first `length` bytes written through input_view().
    bool update(std::uint32_t length) {
        if (length > input_.size()) {
            return false;
        }
        sha_.update(input_.data(), length);
        return true;
    }

    // Finishes the digest and resets, ready for the next file.
    std::string finish_hex() { return xq::to_hex(sha_.final()); }

    // A double holds every byte count up to 2^53 (8 PiB) exactly.
    double bytes_processed() const { return static_cast<double>(sha_.bytes_processed()); }

    void reset() { sha_.reset(); }

    // Returns the chunk buffer's memory to the allocator.
    void release_buffer() { std::vector<std::uint8_t>().swap(input_); }

private:
    xq::Sha256 sha_;
    std::vector<std::uint8_t> input_;
};

// ---- Database -------------------------------------------------------------

JsMatch to_js(const xq::Match& match) {
    JsMatch out;
    out.valid = true;
    out.found = match.found;
    out.family = std::string(match.family);
    out.first_seen_day = match.first_seen_day;
    return out;
}

class Database {
public:
    // Allocates exactly `size` bytes for an incoming database file.
    val staging_view(std::uint32_t size) {
        std::vector<std::uint8_t>(size).swap(staging_);
        return val(emscripten::typed_memory_view(staging_.size(), staging_.data()));
    }

    // Parses the staged bytes. On success the new database replaces the old
    // one; on any error the previously loaded database stays in use. The
    // staging buffer is always freed (the table keeps its own copy).
    std::string load(bool presize_table) {
        xq::LoadOptions options;
        options.presize_table = presize_table;
        xq::DbLoadResult result = xq::SignatureDb::load(staging_.data(), staging_.size(), options);
        std::vector<std::uint8_t>().swap(staging_);
        if (result.error != xq::DbError::Ok) {
            return xq::to_string(result.error);
        }
        db_ = std::move(result.db);
        return xq::to_string(xq::DbError::Ok);
    }

    bool loaded() const { return db_.has_value(); }

    JsDbInfo info() const {
        JsDbInfo out;
        if (!db_) {
            return out;
        }
        const xq::DbInfo& info = db_->info();
        out.loaded = true;
        out.format_version = info.format_version;
        out.flags = info.flags;
        out.sample = info.is_sample();
        out.entry_count = info.entry_count;
        out.family_count = info.family_count;
        out.generated_at = static_cast<double>(info.generated_at);
        out.source = info.source;
        out.integrity = xq::to_hex(info.integrity);
        return out;
    }

    JsTableStats stats() const {
        JsTableStats out;
        if (!db_) {
            return out;
        }
        const xq::TableStats s = db_->table().stats();
        out.entries = static_cast<double>(s.entries);
        out.buckets = static_cast<double>(s.buckets);
        out.empty_buckets = static_cast<double>(s.empty_buckets);
        out.longest_chain = static_cast<double>(s.longest_chain);
        out.average_chain = s.average_chain;
        out.load_factor = s.load_factor;
        out.average_probes = s.average_probes;
        out.rehash_count = static_cast<double>(s.rehash_count);
        out.memory_bytes = static_cast<double>(s.memory_bytes);
        return out;
    }

    // Looks up a 64-character hex SHA-256 (either case).
    JsMatch lookup_hex(const std::string& hex) const {
        const std::optional<xq::Digest> key = xq::parse_hex(hex);
        if (!key) {
            return JsMatch{};
        }
        if (!db_) {
            JsMatch out;
            out.valid = true;
            return out;
        }
        return to_js(db_->lookup(*key));
    }

    // Bucket index the table uses for this digest, for the "How it works"
    // visualisation. kNoBucket for invalid hex or when nothing is loaded.
    std::uint32_t bucket_of_hex(const std::string& hex) const {
        const std::optional<xq::Digest> key = xq::parse_hex(hex);
        if (!key || !db_) {
            return kNoBucket;
        }
        return db_->table().bucket_of(*key);
    }

    // Digests stored in one bucket, newest first, at most `limit` of them.
    val chain_hex(std::uint32_t bucket, std::uint32_t limit) const {
        val out = val::array();
        if (!db_) {
            return out;
        }
        const xq::SignatureTable& table = db_->table();
        std::uint32_t emitted = 0;
        for (std::uint32_t index : table.chain(bucket)) {
            if (emitted == limit) {
                break;
            }
            out.call<void>("push", xq::to_hex(table.key_at(index)));
            ++emitted;
        }
        return out;
    }

    // Times lookups inside WASM, without the JS<->C++ call cost, so the
    // Database page can show what the engine itself does. Same method as the
    // native benchmark (core/bench): queries are copied into an array first,
    // hits are random stored keys, misses are random digests, so every probe
    // lands at a random place in the table.
    JsLookupTiming time_lookups(std::uint32_t iterations) const {
        JsLookupTiming out;
        if (!db_ || iterations == 0) {
            return out;
        }
        const xq::SignatureTable& table = db_->table();
        const std::size_t n = table.size();
        const std::size_t query_count = std::min<std::size_t>(iterations, kTimingQueries);

        SplitMix64 rng(0x5851F42D4C957F2Dull);
        std::vector<xq::Digest> hits;
        std::vector<xq::Digest> misses(query_count);
        if (n > 0) {
            hits.reserve(query_count);
            for (std::size_t i = 0; i < query_count; ++i) {
                hits.push_back(table.key_at(static_cast<std::uint32_t>(rng.next() % n)));
            }
        }
        // A random 256-bit key equal to a stored one: probability ~n / 2^256.
        for (xq::Digest& digest : misses) {
            for (std::size_t i = 0; i < digest.bytes.size(); i += 8) {
                std::uint64_t word = rng.next();
                for (std::size_t b = 0; b < 8; ++b) {
                    digest.bytes[i + b] = static_cast<std::uint8_t>(word >> (8 * b));
                }
            }
        }

        const auto run = [&](const std::vector<xq::Digest>& queries) {
            std::size_t found = 0;
            const double start = emscripten_get_now();
            for (std::uint32_t i = 0; i < iterations; ++i) {
                found += table.contains(queries[i % queries.size()]) ? 1u : 0u;
            }
            sink_ = sink_ + found;  // keep the loop from being optimised away
            return (emscripten_get_now() - start) * 1e6 / iterations;
        };
        out.hit_ns = hits.empty() ? 0.0 : run(hits);
        out.miss_ns = run(misses);
        out.iterations = iterations;
        return out;
    }

private:
    std::optional<xq::SignatureDb> db_;
    std::vector<std::uint8_t> staging_;
    mutable volatile std::size_t sink_ = 0;
};

std::uint32_t engine_abi_version() { return kEngineAbiVersion; }
std::uint32_t db_format_version() { return xq::dbformat::kVersion; }
std::uint32_t max_chunk_bytes() { return kMaxChunkBytes; }

}  // namespace

EMSCRIPTEN_BINDINGS(xq_core) {
    using namespace emscripten;

    function("engineAbiVersion", &engine_abi_version);
    function("dbFormatVersion", &db_format_version);
    function("maxChunkBytes", &max_chunk_bytes);

    value_object<JsDbInfo>("DbInfo")
        .field("loaded", &JsDbInfo::loaded)
        .field("formatVersion", &JsDbInfo::format_version)
        .field("flags", &JsDbInfo::flags)
        .field("sample", &JsDbInfo::sample)
        .field("entryCount", &JsDbInfo::entry_count)
        .field("familyCount", &JsDbInfo::family_count)
        .field("generatedAt", &JsDbInfo::generated_at)
        .field("source", &JsDbInfo::source)
        .field("integrity", &JsDbInfo::integrity);

    value_object<JsTableStats>("TableStats")
        .field("entries", &JsTableStats::entries)
        .field("buckets", &JsTableStats::buckets)
        .field("emptyBuckets", &JsTableStats::empty_buckets)
        .field("longestChain", &JsTableStats::longest_chain)
        .field("averageChain", &JsTableStats::average_chain)
        .field("loadFactor", &JsTableStats::load_factor)
        .field("averageProbes", &JsTableStats::average_probes)
        .field("rehashCount", &JsTableStats::rehash_count)
        .field("memoryBytes", &JsTableStats::memory_bytes);

    value_object<JsMatch>("Match")
        .field("valid", &JsMatch::valid)
        .field("found", &JsMatch::found)
        .field("family", &JsMatch::family)
        .field("firstSeenDay", &JsMatch::first_seen_day);

    value_object<JsLookupTiming>("LookupTiming")
        .field("hitNs", &JsLookupTiming::hit_ns)
        .field("missNs", &JsLookupTiming::miss_ns)
        .field("iterations", &JsLookupTiming::iterations);

    class_<Hasher>("Hasher")
        .constructor<>()
        .function("inputView", &Hasher::input_view)
        .function("update", &Hasher::update)
        .function("finishHex", &Hasher::finish_hex)
        .function("bytesProcessed", &Hasher::bytes_processed)
        .function("reset", &Hasher::reset)
        .function("releaseBuffer", &Hasher::release_buffer);

    class_<Database>("Database")
        .constructor<>()
        .function("stagingView", &Database::staging_view)
        .function("load", &Database::load)
        .function("loaded", &Database::loaded)
        .function("info", &Database::info)
        .function("stats", &Database::stats)
        .function("lookupHex", &Database::lookup_hex)
        .function("bucketOfHex", &Database::bucket_of_hex)
        .function("chainHex", &Database::chain_hex)
        .function("timeLookups", &Database::time_lookups);
}
