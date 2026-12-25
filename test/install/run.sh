#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Installs the package on a clean Debian with the real installer, then uses
# it: test/install/run.sh 12 dist/workbench_X_amd64.deb
set -euo pipefail
cd "$(dirname "$0")/../.."
debian="$1" deb="$(readlink -f "$2")" name="workbench-test-$1"
fail() { echo "FAILED: $*"; docker exec "$name" journalctl -u workbench --no-pager -n 30 || true; exit 1; }
in_vm() { docker exec -i "$name" bash -c "$1"; }

docker run -d --name "$name" --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
 -v "$deb:/workbench.deb:ro" -v "$PWD/packaging:/packaging:ro" "jrei/systemd-debian:$debian" >/dev/null
trap 'docker rm -f "$name" >/dev/null' EXIT
for _ in $(seq 30); do
  case "$(docker exec "$name" systemctl is-system-running 2>/dev/null || true)" in running | degraded) break ;; esac
  sleep 0.5
done
api() { # METHOD PATH [JSON]: a tiny client, so the machine needs no curl
  in_vm "exec 3<>/dev/tcp/127.0.0.1/${port:-7425}; printf '%s\r\n' '$1 /api$2 HTTP/1.0' 'Host: x' 'Content-Type: application/json' 'Cookie: $cookie' 'Content-Length: ${#3}' '' >&3; printf '%s' '$3' >&3; cat <&3"
}
cookie=""

echo "== a used port stops the installer before it changes anything"
in_vm 'systemd-run -q --unit=blocker perl -MIO::Socket::INET -e "print(IO::Socket::INET->new(LocalPort=>7425,Listen=>1), sleep 999)"; sleep 1'
if in_vm 'bash /packaging/install.sh --deb /workbench.deb' >"/tmp/out-$debian" 2>&1; then fail "installed on a used port"; fi
grep -q "already uses port 7425" "/tmp/out-$debian" || fail "wrong message: $(cat "/tmp/out-$debian")"
in_vm 'test ! -e /usr/bin/workbench; systemctl stop blocker'

echo "== install"
out="$(in_vm 'cat /packaging/install.sh | bash -s -- --deb /workbench.deb' 2>&1)" || fail "$out"
echo "$out"
code="$(in_vm 'workbench setup-code')"
grep -q "Setup code: $code" <<<"$out" || fail "the installer did not show the setup code"
# shellcheck disable=SC2016
grep -q "http://[0-9.]*:7425" <<<"$out" || fail "the installer did not show an address"
# shellcheck disable=SC2016 # the machine under test fills this in
in_vm 'test "$(stat -c %U "/proc/$(systemctl show -P MainPID workbench)")" = workbench' || fail "runs as the wrong user"
in_vm 'systemd-analyze security workbench.service | tail -n1' || true

echo "== the speech program finds its libraries"
in_vm '/usr/lib/workbench/sherpa-onnx-offline --help 2>&1 | grep -q -- --encoder' || fail "speech program"

echo "== use"
r="$(api POST /setup "{\"code\":\"$code\",\"password\":\"a password for the test\"}")"
grep -q "200 OK" <<<"$r" || fail "setup: $r"
cookie="$(sed -n 's/^Set-Cookie: \([^;]*\);.*/\1/p' <<<"$r")"
api POST /projects '{"name":"Lamp"}' | grep '"id":1' >/dev/null || fail "create"

echo "== backup, change, restore"
in_vm 'cd /root && workbench backup b.zip'
api POST /projects '{"name":"Chair"}' >/dev/null
in_vm 'cd /root && if echo no | workbench restore b.zip; then exit 1; fi' || fail "restored without a yes"
in_vm 'cd /root && workbench restore --yes b.zip' || fail "restore"
sleep 1
r="$(api GET /projects '')"
if grep -q Chair <<<"$r"; then fail "the backup was not put back"; fi
grep -q Lamp <<<"$r" || { cookie="$(api POST /login '{"password":"a password for the test"}' | sed -n 's/^Set-Cookie: \([^;]*\);.*/\1/p')"; api GET /projects '' | grep Lamp >/dev/null || fail "restore lost Lamp"; }
in_vm 'ls -d /var/lib/workbench/before-restore-*' >/dev/null || fail "the old data was not kept"

echo "== install again, on another port"
in_vm 'bash /packaging/install.sh --deb /workbench.deb --port 7500' | grep "Sign in with the password" >/dev/null || fail "again"
port=7500
in_vm 'bash /packaging/install.sh --deb /workbench.deb' | grep ":7500" >/dev/null || fail "forgot the port"

echo "== forgotten password"
in_vm 'workbench reset-password' | grep "choose a new password" >/dev/null || fail "reset"
api GET /state '' | grep '"setup":true' >/dev/null || fail "reset did not work"

echo "== remove keeps the projects"
in_vm 'apt-get remove -y -qq workbench >/dev/null 2>&1; test ! -e /usr/bin/workbench && test -s /var/lib/workbench/workbench.db' || fail "remove"
echo "all good on Debian $debian"
