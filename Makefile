# XeshQalqon — top-level entry point. Each phase adds its targets here.
#
# Prerequisites: g++ (C++17), Python 3, Node >= 22.12 and Emscripten
# (version in .emsdk-version; run `source ~/emsdk/emsdk_env.sh` first).
#
#   make check          everything CI runs
#   make check-native   secret scan, scanner tests, C++ tests, SHA-256
#                       cross-check, mutation check, database builder tests
#                       (no Node/Emscripten needed)
#   make test           C++ tests only (ASan + UBSan)
#   make bench          C++ benchmark (-O3)
#   make wasm           build the WebAssembly engine into web/src/core/generated
#   make db-test        database builder tests, incl. Python vs C++ loader
#   make sample-db      build + gate the sample database into web/public/db
#   make ember-db       build + gate the EMBER2024 database into build/db-ember2024
#                       (EMBER_DIR=directory with the downloaded zip files)
#   make ember-release  pin build/db-ember2024 in deploy/db-release.json and
#                       write its RELEASE_NOTES.md (after ember-db)
#   make release-db     download the pinned release into web/public/db, stop
#                       on any difference, gate it (what the deploy runs)
#   make web-check      type check, lint, unit tests, production build, size budget
#   make web-slow       hash 4 GiB + 3 bytes through WebAssembly (about a minute)
#   make e2e            Playwright end-to-end tests against the production build
#   make bench-web      WebAssembly benchmarks in Node
#   make secrets-check  scan working tree and git history for secrets
#   make clean

PYTHON ?= python3
NPM    ?= npm

.PHONY: check check-native test crosscheck mutants bench secrets-check tools-test \
        wasm web-deps web-check web-slow e2e bench-web db-test sample-db ember-db \
        ember-release release-db xqdbcheck clean

check: check-native web-check web-slow e2e

check-native: secrets-check tools-test test crosscheck mutants db-test

test:
	$(MAKE) -C core test

crosscheck:
	$(MAKE) -C core crosscheck

mutants:
	$(MAKE) -C core mutants

bench:
	$(MAKE) -C core bench

secrets-check:
	$(PYTHON) -I tools/ci/scan_secrets.py --history

tools-test:
	$(PYTHON) -I -m unittest discover -s tools/ci -p 'test_*.py' -v

wasm:
	$(MAKE) -C core wasm

xqdbcheck:
	$(MAKE) -C core xqdbcheck

XQDBCHECK := $(abspath core/build/xqdbcheck)
EICAR_SHA256 := 275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f
# printf 'XeshQalqon synthetic test file #1\n' | sha256sum
SAMPLE_TEST_1_SHA256 := 4331d41467ff176a30dc5426c5fdc1ba4763ae552d2ca1b47551375fcffc634c

db-test: xqdbcheck
	XQDBCHECK=$(XQDBCHECK) $(PYTHON) -I -m unittest discover -s tools/db/tests -t tools/db

# The site ships this database (synthetic data plus the EICAR hash) until
# real data may be published. Same gate as the real database in CI.
sample-db: xqdbcheck
	rm -rf web/public/db
	$(PYTHON) -I tools/db/build_db.py sample --out web/public/db
	$(PYTHON) -I tools/db/build_db.py verify --dir web/public/db --xqdbcheck $(XQDBCHECK) \
		--expect-found $(EICAR_SHA256) --expect-found $(SAMPLE_TEST_1_SHA256)

# EMBER2024 (Apache-2.0): malicious records of the test split (the last 12
# weeks, 2024-09-22 .. 2024-12-14) and the challenge set, plus the EICAR
# entry for the self-test. NOTICE.txt and the licence are written next to
# the database. Download: docs/db-pipeline.md.
EMBER_DIR   ?= $(HOME)/ember2024
EMBER_FILES := Win32_test Win64_test Dot_Net_test APK_test ELF_test PDF_test challenge
EMBER_OUT   := build/db-ember2024

ember-db: xqdbcheck
	rm -rf $(EMBER_OUT)
	$(PYTHON) -I tools/db/build_db.py ember --with-eicar \
		$(foreach f,$(EMBER_FILES),--input $(EMBER_DIR)/$(f).zip) \
		--out $(EMBER_OUT) --report build/ember-report.json
	$(PYTHON) -I tools/db/build_db.py verify --dir $(EMBER_OUT) --require-real \
		--xqdbcheck $(XQDBCHECK) --expect-found $(EICAR_SHA256)

# The site's database is published as the files of a GitHub release.
# deploy/db-release.json (committed) pins the size and SHA-256 of each file:
# the deploy downloads them and stops on any difference (docs/adr/0008).
DB_PIN            := deploy/db-release.json
EMBER_RELEASE_URL := https://github.com/gulomov4017-oss/xesh-qalqon/releases/download/db-ember2024/

ember-release: xqdbcheck
	$(PYTHON) -I tools/db/build_db.py verify --dir $(EMBER_OUT) --require-real \
		--xqdbcheck $(XQDBCHECK) --expect-found $(EICAR_SHA256)
	$(PYTHON) -I tools/db/build_db.py pin-release --dir $(EMBER_OUT) --url $(EMBER_RELEASE_URL) --pin $(DB_PIN)
	$(PYTHON) -I tools/db/build_db.py check-release --dir $(EMBER_OUT) --pin $(DB_PIN)

release-db: xqdbcheck
	rm -rf web/public/db
	$(PYTHON) -I tools/db/build_db.py fetch-release --pin $(DB_PIN) --out web/public/db
	$(PYTHON) -I tools/db/build_db.py verify --dir web/public/db --require-real \
		--xqdbcheck $(XQDBCHECK) --expect-found $(EICAR_SHA256)

# npm ci installs exactly what package-lock.json lists; re-run when it changes.
web/node_modules/.package-lock.json: web/package-lock.json
	cd web && $(NPM) ci

web-deps: web/node_modules/.package-lock.json

web-check: wasm sample-db web-deps
	cd web && $(NPM) run typecheck && $(NPM) run lint && $(NPM) test && $(NPM) run build && $(NPM) run size

web-slow: wasm web-deps
	cd web && $(NPM) run test:slow

e2e: wasm sample-db web-deps
	cd web && $(NPM) run e2e

bench-web: wasm web-deps
	cd web && $(NPM) run bench

clean:
	$(MAKE) -C core clean
	rm -rf web/dist web/test-results web/playwright-report web/public/db
