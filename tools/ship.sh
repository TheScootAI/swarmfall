#!/bin/bash
# Stamp, test, commit, and (only with --push) push: tools/ship.sh "commit message" [--push] [--tests quick|changed|all|full|none]
# Tests default to --changed (quick plus the groups the change can reach). The commit takes every tracked change
# (git commit -a) plus index.html; new files must be added by hand first. Stops before committing if a test fails.
# Remember the attribution lines your session asks for at the end of the message.
set -e
cd "$(git rev-parse --show-toplevel)"
msg=""; push=0; tests=changed
while [ $# -gt 0 ]; do case "$1" in
  --push) push=1;; --tests) tests=$2; shift;; --tests=*) tests=${1#--tests=};; *) msg=$1;; esac; shift; done
[ -n "$msg" ] || { echo 'usage: tools/ship.sh "commit message" [--push] [--tests quick|changed|all|full|none]'; exit 1; }
node tools/stamp.js
case "$tests" in
  none) echo "tests: none run";;
  quick) node tools/smoke.js;;
  *) node tools/smoke.js --$tests;;
esac
git add index.html
git commit -qa -m "$msg"
git log --oneline -1
if [ $push = 1 ]; then git push -q -u origin HEAD && echo "pushed $(git rev-parse --abbrev-ref HEAD)"; else echo "not pushed (add --push)"; fi
