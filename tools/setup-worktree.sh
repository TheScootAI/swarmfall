#!/bin/bash
# A fresh working copy for a branch, ready to test: tools/setup-worktree.sh <dir> <branch> [base, default origin/main]
# Makes the worktree (a new branch from base, or the existing branch), then links tools/node_modules to the main
# checkout's, so `node tools/smoke.js` runs at once. The link is ignored by git (tools/.gitignore): never commit it.
set -e
dir=$1; branch=$2; base=${3:-origin/main}
[ -n "$dir" ] && [ -n "$branch" ] || { echo "usage: tools/setup-worktree.sh <dir> <branch> [base]"; exit 1; }
main=$(git rev-parse --path-format=absolute --git-common-dir | sed 's#/\.git$##')
git fetch -q origin || true
if [ ! -d "$dir" ]; then
  if git show-ref -q --verify "refs/heads/$branch"; then git worktree add -q "$dir" "$branch";
  elif git show-ref -q --verify "refs/remotes/origin/$branch"; then git worktree add -q -b "$branch" "$dir" "origin/$branch";
  else git worktree add -q -b "$branch" "$dir" "$base"; fi
fi
if [ ! -e "$dir/tools/node_modules" ]; then
  [ -d "$main/tools/node_modules" ] || (cd "$main/tools" && npm install --silent)
  ln -s "$main/tools/node_modules" "$dir/tools/node_modules"
fi
echo "ready: $dir on $(git -C "$dir" rev-parse --abbrev-ref HEAD) ($(git -C "$dir" log --oneline -1 | cut -c1-60))"
