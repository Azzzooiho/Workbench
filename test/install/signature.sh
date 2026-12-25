#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The installer accepts only a file that is signed by the project, unchanged,
# for exactly the version asked for. Needs minisign.
set -euo pipefail
cd "$(dirname "$0")/../.."
here="$PWD"
export WORKBENCH_INSTALL_SOURCED=1
# shellcheck source=packaging/install.sh
. packaging/install.sh
[ "$SIGNING_KEYS" = "$(grep -v '^untrusted' packaging/signing.pub | xargs)" ] || die "install.sh and signing.pub have different keys"
dir="$(mktemp -d)"
trap 'rm -rf -- "${dir:?}"' EXIT
cd "$dir"
for k in old new wrong; do minisign -G -W -f -p $k.pub -s $k.key >/dev/null; done
mkdir d
echo package > d/w.deb
(cd d && sha256sum w.deb > checksums.txt)
SIGNING_KEYS="$(tail -n1 old.pub) $(tail -n1 new.pub)"
sign() { minisign -S -s "$1.key" -m d/checksums.txt -x d/checksums.txt.minisig -t "$2" >/dev/null; }
refuse() { if (verify "$1" d w.deb) 2>/dev/null; then echo "FAILED: accepted $2"; exit 1; fi; echo "ok: refuses $2"; }
sign new "workbench 1.0.0"; (verify 1.0.0 d w.deb)
sign old "workbench 1.0.0"; (verify 1.0.0 d w.deb)
refuse 1.0.1 "another version"
sign new "hearthkeep 1.0.0"; refuse 1.0.0 "another program"
sign wrong "workbench 1.0.0"; refuse 1.0.0 "a strange key"
sign new "workbench 1.0.0"; echo changed >> d/w.deb; refuse 1.0.0 "a changed file"
rm d/checksums.txt.minisig; refuse 1.0.0 "a file without a signature"
cd "$here"
