# XeshQalqon — top-level entry point. Each phase adds its targets here.
#
#   make check          everything CI runs: secret scan, scanner tests, C++ tests,
#                       SHA-256 cross-check, mutation check
#   make test           C++ tests only (ASan + UBSan)
#   make bench          C++ benchmark (-O3)
#   make secrets-check  scan working tree and git history for secrets
#   make clean

PYTHON ?= python3

.PHONY: check test crosscheck mutants bench secrets-check tools-test clean

check: secrets-check tools-test test crosscheck mutants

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

clean:
	$(MAKE) -C core clean
