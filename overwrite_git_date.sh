#!/usr/bin/env bash
#
# Rewrite the author and committer dates of <commit> and every descendant
# up to HEAD, setting them to the current time.
#
# Commit contents, messages and topology are unchanged; only the dates (and
# therefore the commit hashes) change. A backup branch is created first.
#
# Usage: ./overwrite_git_date.sh <commit>

set -euo pipefail

usage() {
    cat <<'EOF'
Usage: ./overwrite_git_date.sh <commit>

Rewrite the author and committer dates of <commit> and all of its
descendants up to HEAD, setting them to the current time.

The commit content is unchanged, so only the hashes and dates change.
Only the currently checked-out branch is rewritten; a backup branch is
created before rewriting.

Examples:
  ./overwrite_git_date.sh dc2e3cc
  ./overwrite_git_date.sh HEAD~3

Exit status:
  0  dates rewritten
  1  bad usage or git error
EOF
}

if [ "$#" -ne 1 ] || [ "$1" = "-h" ] || [ "$1" = "--help" ]; then
    usage
    exit 1
fi

TARGET="$1"

if ! git rev-parse --git-dir >/dev/null 2>&1; then
    echo "Error: not inside a git repository." >&2
    exit 1
fi

if ! git rev-parse --verify --quiet "${TARGET}^{commit}" >/dev/null; then
    echo "Error: '$TARGET' is not a valid commit." >&2
    exit 1
fi

TARGET_SHA="$(git rev-parse "${TARGET}^{commit}")"

if ! git merge-base --is-ancestor "$TARGET_SHA" HEAD; then
    echo "Error: '$TARGET' is not an ancestor of HEAD." >&2
    exit 1
fi

OLD_HEAD="$(git rev-parse HEAD)"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
BACKUP="backup/${BRANCH}-$(date +%Y%m%d-%H%M%S)"

# filter-branch needs a clean index/work tree; stash tracked changes.
STASHED=0
restore_stash() {
    if [ "$STASHED" = "1" ]; then
        echo "Restoring stashed changes..."
        if ! git stash pop; then
            echo "WARNING: could not restore the stash; check 'git stash list'." >&2
        fi
    fi
}
trap restore_stash EXIT

if ! git diff-index --quiet HEAD --; then
    echo "Working tree has uncommitted changes; stashing them temporarily..."
    git stash push -m "overwrite_git_date.sh auto-stash $(date +%Y%m%d-%H%M%S)" >/dev/null
    STASHED=1
fi

# Build the range that includes TARGET itself.
if PARENT="$(git rev-parse --verify --quiet "${TARGET_SHA}^")"; then
    RANGE="${PARENT}..HEAD"
else
    RANGE="HEAD"
fi

echo "Repository:  $(git rev-parse --show-toplevel)"
echo "Branch:      ${BRANCH}"
echo "From:        ${TARGET_SHA:0:12} ($(git log -1 --format='%s' "$TARGET_SHA"))"
echo "To:          ${OLD_HEAD:0:12} (HEAD)"
echo "Commits:     $(git rev-list --count "${RANGE}")"
echo "Backup at:   ${BACKUP}"
echo

git branch "$BACKUP" "$OLD_HEAD"

# date -R is evaluated once per commit, so timestamps are "now" and
# naturally increase while the commits are replayed in order.
git filter-branch -f --env-filter '
GIT_AUTHOR_DATE="$(date -R)"
GIT_COMMITTER_DATE="$(date -R)"
' -- "$RANGE"

NEW_HEAD="$(git rev-parse HEAD)"

echo
echo "Done."
echo "  old HEAD: ${OLD_HEAD}"
echo "  new HEAD: ${NEW_HEAD}"
echo "  backup:   ${BACKUP}"
echo
git log --format='%h %ci %ai %s' "${RANGE}"