#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Fetches the speech program that goes into the package: speech.sh FOLDER.
# Only the exact file that was tested is accepted.
set -euo pipefail
out="${1:?say which folder}"
name="sherpa-onnx-v2.0.4-linux-x64-shared-no-tts"
sum="cfcec5d93bf52bd3d4653fe766a6cf6018ca2986563a4245617b9353c1eb1327"
mkdir -p "$out"
tmp="$(mktemp -d)"
trap 'rm -rf -- "${tmp:?}"' EXIT
curl -fsSL --retry 3 -o "$tmp/s.tar.bz2" "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/$name.tar.bz2"
echo "$sum  $tmp/s.tar.bz2" | sha256sum -c --quiet
tar -xjf "$tmp/s.tar.bz2" -C "$tmp" "$name/bin/sherpa-onnx-offline" "$name/lib/libonnxruntime.so"
cp "$tmp/$name/bin/sherpa-onnx-offline" "$tmp/$name/lib/libonnxruntime.so" "$out/"
touch "$out"
