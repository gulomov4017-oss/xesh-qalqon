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
#   make web-check      type check, lint, unit tests, production build, size budget
#   make web-slow       hash 4 GiB + 3 bytes through WebAssembly (about a minute)
#   make e2e            Playwright end-to-end tests against the production build
#   make bench-web      WebAssembly benchmarks in Node
#   make secrets-check  scan working tree and git history for secrets
#   make clean

PYTHON ?= python3
NPM    ?= npm

.PHONY: check check-native test crosscheck mutants bench secrets-check tools-test \
        wasm web-deps web-check web-slow e2e bench-web db-test sample-db xqdbcheck clean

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
	$(PYTHON) -I tools/db/build_db.py sample --out web/public/db
	$(PYTHON) -I tools/db/build_db.py verify --dir web/public/db --xqdbcheck $(XQDBCHECK) \
		--expect-found $(EICAR_SHA256) --expect-found $(SAMPLE_TEST_1_SHA256)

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
