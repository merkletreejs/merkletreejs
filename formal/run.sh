#!/usr/bin/env bash
# Checks the TLA+ proofs with TLAPS and the queue model with TLC.
# Needs Java 11 or newer, curl, and Linux on x86-64 for the TLAPS download.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cache="$here/.cache"
mkdir -p "$cache"

tlc_version=1.8.0
tlc_jar="$cache/tla2tools-$tlc_version.jar"
if [ ! -f "$tlc_jar" ]; then
  curl -fsSL -o "$tlc_jar.tmp" "https://github.com/tlaplus/tlaplus/releases/download/v$tlc_version/tla2tools.jar"
  mv "$tlc_jar.tmp" "$tlc_jar"
fi

tlapm_version=1.6.0-pre
tlapm="$cache/tlapm/bin/tlapm"
if [ ! -x "$tlapm" ]; then
  curl -fsSL -o "$cache/tlapm.tar.gz" \
    "https://github.com/tlaplus/tlapm/releases/download/$tlapm_version/tlapm-$tlapm_version-x86_64-linux-gnu.tar.gz"
  tar xzf "$cache/tlapm.tar.gz" -C "$cache"
  rm "$cache/tlapm.tar.gz"
fi

cd "$here"

echo "TLAPS: MerkleProofSoundness.tla"
"$tlapm" --cleanfp MerkleProofSoundness.tla 2>&1 | grep -E "obligations|error" | grep -v "Zenon error"

echo "TLC: MerkleQueues.tla"
meta="$(mktemp -d)"
trap 'rm -rf "$meta"' EXIT
java -XX:+UseParallelGC -cp "$tlc_jar" tlc2.TLC -workers 1 -metadir "$meta" \
  -config MerkleQueues.cfg MerkleQueues.tla 2>&1 | grep -E "Error|No error has been found"
