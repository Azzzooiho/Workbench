#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Updates a real installation the way the button does, on a clean Debian:
# run.sh 12 FOLDER (made by build.sh).
set -euo pipefail
cd "$(dirname "$0")/../.."
debian="$1" site="$(readlink -f "$2")" name="workbench-update-$1"
in_vm() { docker exec -i "$name" bash -c "$1"; }
fail() { echo "FAILED: $*"; in_vm 'cat /var/lib/workbench-update/state.json; journalctl -u "workbench*" --no-pager -n 40' || true; exit 1; }
docker run -d --name "$name" --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /run/lock \
  -v "$site:/site:ro" -v "$PWD/packaging:/packaging:ro" "jrei/systemd-debian:$debian" >/dev/null
trap 'docker rm -f "$name" >/dev/null' EXIT
for _ in $(seq 30); do
  case "$(docker exec "$name" systemctl is-system-running 2>/dev/null || true)" in running | degraded) break ;; esac
  sleep 0.5
done

# A web server for the pretend releases, from what every Debian has.
in_vm 'cat > /srv.sh; chmod +x /srv.sh' <<'EOF'
#!/bin/bash
read -r _ path _; while read -r l && [ "$l" != $'\r' ]; do :; done
f="/site$path"; [ "$path" = /list.json ] && f="/site/list-$(cat /newest).json"
[ -f "$f" ] || { printf 'HTTP/1.0 404 no\r\n\r\n'; exit; }
printf 'HTTP/1.0 200 ok\r\nContent-Length: %s\r\n\r\n' "$(stat -c %s "$f")"; cat "$f"
EOF
# shellcheck disable=SC2016
in_vm 'echo 1.0.0 > /newest; cd /etc/systemd/system
printf "[Socket]\nListenStream=127.0.0.1:9000\nAccept=yes\nMaxConnections=64\n" > site.socket
printf "[Service]\nExecStart=/srv.sh\nStandardInput=socket\nStandardOutput=socket\n" > site@.service
for s in workbench workbench-update; do mkdir -p $s.service.d; printf "[Service]\nEnvironment=WORKBENCH_TEST_RELEASES=http://127.0.0.1:9000\n" > $s.service.d/test.conf; done
systemctl daemon-reload; systemctl start site.socket'

in_vm 'bash /packaging/install.sh --deb /site/v1.0.0/workbench_1.0.0_amd64.deb' >/dev/null 2>&1 || fail install
cookie=""
api() { # METHOD PATH [JSON]
  in_vm "exec 3<>/dev/tcp/127.0.0.1/7425; printf '%s\r\n' '$1 /api$2 HTTP/1.0' 'Host: x' 'Content-Type: application/json' 'Cookie: $cookie' 'Content-Length: ${#3}' '' >&3; printf '%s' '$3' >&3; cat <&3" 2>/dev/null
}
r="$(api POST /setup "{\"code\":\"$(in_vm 'workbench setup-code')\",\"password\":\"a password for the test\"}")"
cookie="$(sed -n 's/^Set-Cookie: \([^;]*\);.*/\1/p' <<<"$r")"
[ -n "$cookie" ] || fail "setup: $r"
api POST /projects '{"name":"Lamp"}' >/dev/null
installed() { in_vm "dpkg-query -W -f '\${Version}' workbench"; }

# press VERSION: check, press Update now, wait for the end.
press() {
  in_vm "echo $1 > /newest"
  api POST /update/check '' | grep "\"latest\":\"$1\"" >/dev/null || fail "$1 was not offered"
  api POST /update "{\"version\":\"$1\"}" | grep "200 OK" >/dev/null || fail "$1 was refused"
  local v=""
  for _ in $(seq 240); do
    sleep 0.5
    v="$(api GET /update '' || true)"
    if grep -q "\"to\":\"$1\"" <<<"$v" && ! grep -q '"finished":0' <<<"$v"; then
      sed -n 's/.*"phase":"\([^"]*\)".*"problem":"\([^"]*\)".*/\1 \2/p' <<<"$v"
      return
    fi
  done
  echo "timeout: $v"
}
expect() { # VERSION RESULT INSTALLED
  local got
  got="$(press "$1")"
  [ "$got" = "$2" ] || fail "$1: $got, not $2"
  [ "$(installed)" = "$3" ] || fail "$(installed) is installed, not $3"
  api GET /projects '' | grep Lamp >/dev/null || fail "the project is gone, or signed out"
  echo "ok: $1 -> $2"
}
expect 1.0.1 "done " 1.0.1
expect 1.0.2 "went_back broken" 1.0.1
in_vm 'grep -q "broken on purpose" /var/lib/workbench-update/state.json' || fail "the reason is missing"
expect 1.0.3 "failed changed" 1.0.1
expect 1.0.4 "failed unsigned" 1.0.1

# The web part can read how it goes, and nothing else.
in_vm 'setpriv --reuid workbench --regid workbench --clear-groups bash -c "test -r /var/lib/workbench-update/state.json && ! ls /var/lib/workbench-update/work 2>/dev/null && ! touch /var/lib/workbench-update/x 2>/dev/null"' || fail "the helper's folder is open"
echo "ok: the helper's folder is closed"

# The power goes while a new version is being installed.
# shellcheck disable=SC2016
in_vm 'systemctl stop workbench; w=/var/lib/workbench-update/work; cp /var/lib/workbench/workbench.db* $w/; echo ruined > /var/lib/workbench/workbench.db
rm -f /var/lib/workbench/workbench.db-*; cp /site/v1.0.1/*.deb $w/old.deb
echo "{\"phase\":\"installing\",\"from\":\"1.0.1\",\"to\":\"1.0.2\",\"started\":1,\"finished\":0}" > /var/lib/workbench-update/state.json
systemctl is-enabled -q workbench-update.service && systemctl start workbench-update.service'
api GET /projects '' | grep Lamp >/dev/null || fail "not repaired after a power cut"
in_vm 'grep -q "went_back.*interrupted" /var/lib/workbench-update/state.json' || fail "state after a power cut"
echo "ok: repaired after a power cut"
in_vm "apt-get purge -y -q workbench" >/dev/null 2>&1 || fail purge
in_vm "test ! -e /var/lib/workbench-update && test -s /var/lib/workbench/workbench.db" || fail "purge must remove the helper's folder and keep the projects"
echo "ok: removing it keeps the projects"
echo "all good on Debian $debian"
