#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Makes dist/workbench_VERSION_amd64.deb from bin/workbench and bin/speech.
set -euo pipefail
cd "$(dirname "$0")/.."
version="${1:?say which version}"
# Debian versions start with a number, and "~" sorts before the release.
case "$version" in
  [0-9]*.*) version="${version/-/\~}" ;;
  *) version="0.0.0~$version" ;;
esac
name="workbench_${version/\~/-}_amd64.deb"
root="$(mktemp -d)"
trap 'rm -rf -- "${root:?}"' EXIT
chmod 0755 "$root"
install -D -m 0755 "${BINARY:-bin/workbench}" "$root/usr/bin/workbench"
install -D -m 0755 bin/speech/sherpa-onnx-offline "$root/usr/lib/workbench/sherpa-onnx-offline"
install -D -m 0644 bin/speech/libonnxruntime.so "$root/usr/lib/workbench/libonnxruntime.so"
install -D -m 0644 packaging/systemd/workbench.service "$root/usr/lib/systemd/system/workbench.service"
install -m 0644 packaging/systemd/workbench-update.{service,path} "$root/usr/lib/systemd/system/"
install -D -m 0644 packaging/systemd/sysusers.conf "$root/usr/lib/sysusers.d/workbench.conf"
install -D -m 0644 LICENSE "$root/usr/share/doc/workbench/copyright"
install -D -m 0644 THIRD-PARTY.md "$root/usr/share/doc/workbench/THIRD-PARTY.md"
install -d -m 0755 "$root/DEBIAN"
install -m 0755 packaging/deb/* "$root/DEBIAN/"
cat > "$root/DEBIAN/control" <<EOF
Package: workbench
Version: $version
Architecture: amd64
Maintainer: Workbench contributors <https://github.com/azzzooiho/workbench>
Section: web
Priority: optional
Depends: systemd, libc6 (>= 2.17), libstdc++6, libgcc-s1
Installed-Size: $(du -sk "$root/usr" | cut -f1)
Homepage: https://github.com/azzzooiho/workbench
Description: Projects and 3D parts on your own server
 Shows a project as a see-through model that becomes solid part by part.
EOF
mkdir -p dist
dpkg-deb --root-owner-group -Zxz --build "$root" "dist/$name"
