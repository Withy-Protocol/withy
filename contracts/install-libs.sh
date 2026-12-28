#!/usr/bin/env bash
# Downloads the contract libraries at the exact commits that were tested.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p lib
get() {
  if [ -e "lib/$1/.git" ]; then echo "$1 is already here"; return; fi
  mkdir -p "lib/$1"
  ( cd "lib/$1" && git init -q && git fetch -q --depth 1 "https://github.com/$2" "$3" && git checkout -q FETCH_HEAD )
  echo "$1 $3"
}
get forge-std              foundry-rs/forge-std                bf647bd6046f2f7da30d0c2bf435e5c76a780c1b
get openzeppelin-contracts OpenZeppelin/openzeppelin-contracts acd4ff74de833399287ed6b31b4debf6b2b35527
get pq-verifier-interface  skalenetwork/pq-verifier-interface  6efa8e3eed3d89c301856e3fa8bb74b63eaa9f02
get mldsa-solidity         skalenetwork/mldsa-solidity         088fee22dcacfc788fbf79bcc1b62daf4f26a5cf
get pq-verifiers           Qloak-ai/pq-verifiers               d93cab9338e02c58c9c9e8b16d1473680eb14b7a
