#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Makes pretend releases, signed with a throwaway key: build.sh FOLDER.
# 1.0.0 and 1.0.1 are the real program, 1.0.2 damages the database and stops,
# 1.0.3 was changed after signing, 1.0.4 is not signed.
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$(readlink -m "${1:?say which folder}")"
mkdir -p "$out/bin"
minisign -G -W -f -p "$out/key.pub" -s "$out/test.key" >/dev/null
key="$(tail -n1 "$out/key.pub")"
module=github.com/azzzooiho/workbench/internal/release
one() {
  local v="$1"
  if [ "$v" = 1.0.2 ]; then
    cp test/update/broken.sh "$out/bin/$v"
  else
    CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=$v -X $module.testKey=$key" -o "$out/bin/$v" ./cmd/workbench
  fi
  chmod +x "$out/bin/$v"
  BINARY="$out/bin/$v" packaging/build-deb.sh "$v" >/dev/null
  mkdir -p "$out/v$v"
  mv "dist/workbench_${v}_amd64.deb" "$out/v$v/"
  (cd "$out/v$v" && sha256sum -- *.deb > checksums.txt)
  minisign -S -s "$out/test.key" -m "$out/v$v/checksums.txt" -t "workbench $v" </dev/null >/dev/null
}
list="" jobs=()
for v in 1.0.0 1.0.1 1.0.2 1.0.3 1.0.4; do
  one "$v" &
  jobs+=($!)
  list="{\"tag_name\":\"v$v\",\"body\":\"- News of $v\",\"published_at\":\"2027-01-01T00:00:00Z\"},$list"
  echo "[${list%,}]" > "$out/list-$v.json"
done
for job in "${jobs[@]}"; do wait "$job"; done
echo changed >> "$out/v1.0.3/workbench_1.0.3_amd64.deb"
mv "$out/v1.0.4/checksums.txt.minisig" "$out/v1.0.4/removed"
chmod -R a+rX "$out"
