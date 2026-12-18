#!/usr/bin/env bash
set -euo pipefail
# Dedicated checkout only. Never run against the legacy scraper's historical worktree.
release="${COVERAGE_RELEASE:-/home/scraper/ski-coverage}"
export COVERAGE_DATA_REPO="${COVERAGE_DATA_REPO:-/home/scraper/ski-coverage-data}"
export DATA_ROOT="$COVERAGE_DATA_REPO/data"
export COVERAGE_MANIFEST="$release/.cache/coverage-manifest.json"
export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o UserKnownHostsFile=/home/scraper/.ssh/coverage_known_hosts"
mkdir -p "$release/.cache"
exec 9>"$release/.cache/publish.lock"
flock -n 9 || exit 0
cd "$COVERAGE_DATA_REPO"
# Retain any interrupted attempt for inspection, then start from current main.
if [[ -n "$(git status --porcelain)" ]]; then
  git stash push --include-untracked -m "coverage interrupted $(date -u +%Y%m%dT%H%M%SZ)"
fi
git fetch origin main
if ! git merge-base --is-ancestor HEAD origin/main; then
  git branch "coverage-recovery/$(date -u +%Y%m%dT%H%M%SZ)" HEAD
fi
git checkout -B coverage-publisher origin/main
node "$release/scripts/coverage-sparse.js"
cd "$release"
node scripts/run-coverage.js --publish
node scripts/commit-coverage.js
cd "$COVERAGE_DATA_REPO"
# No force pushes or rebasing of observations. A concurrent publisher causes a safe failure.
git push origin HEAD:main
