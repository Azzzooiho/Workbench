#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Installs Workbench on Debian 12 or 13, or updates it. Your projects are kept.
#
#   curl -fsSL https://raw.githubusercontent.com/azzzooiho/workbench/main/packaging/install.sh | sudo bash
#
# Options (after "sudo bash -s --"):
#   --version X.Y.Z   install this release instead of the newest one
#   --port N          use another port than 7425
#   --deb FILE        install this package from disk; its signature is not checked
set -euo pipefail

REPO="azzzooiho/workbench"
# The keys in packaging/signing.pub, separated by spaces. A release must be
# signed with one of them. There is room for two, so a key can be replaced.
SIGNING_KEYS="RWQQpSZP/FH3b0ooZ9ZCIGaVPnT0DGjZCpEtv0o6PlswJ8YMXUea0mQF"
PORT=""
WANT=""
DEB=""
WORKDIR=""

say() { printf '\033[1;33m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }

parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --version) WANT="${2:?--version needs a number}"; WANT="${WANT#v}"; shift 2 ;;
      --port) PORT="${2:?--port needs a number}"; shift 2 ;;
      --deb) DEB="$(readlink -f "${2:?--deb needs a file}")"; shift 2 ;;
      *) die "there is no option $1" ;;
    esac
  done
  if [ -n "$PORT" ] && ! { [[ "$PORT" =~ ^[0-9]{4,5}$ ]] && [ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ]; }; then
    die "the port must be a number from 1024 to 65535"
  fi
}

check_system() {
  [ "$(id -u)" -eq 0 ] || die "this needs administrator rights. Put sudo in front of the command."
  [ "$(uname -m)" = x86_64 ] || die "Workbench needs a 64-bit Intel or AMD computer."
  local os
  # In a subshell, because the file sets variables such as VERSION.
  # shellcheck disable=SC1091
  os="$(. /etc/os-release; echo "${ID:-} ${VERSION_ID:-}")"
  case "$os" in
    "debian 12" | "debian 13") ;;
    *) die "Workbench needs Debian 12 or 13. This is $os. Nothing was changed." ;;
  esac
  command -v systemctl >/dev/null || die "systemd is missing. Nothing was changed."
}

current_port() {
  local p
  p="$(sed -n 's/^WORKBENCH_LISTEN=.*:\([0-9]*\)$/\1/p' /etc/default/workbench 2>/dev/null | tail -n1)"
  echo "${p:-7425}"
}

port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

check_port() {
  local now
  now="$(current_port)"
  PORT="${PORT:-$now}"
  if systemctl is-active --quiet workbench.service && [ "$PORT" = "$now" ]; then return; fi
  if port_busy "$PORT"; then
    die "another program already uses port $PORT. Nothing was changed. Run the installer again with another port, such as: sudo bash -s -- --port 7426"
  fi
}

apt_get() { DEBIAN_FRONTEND=noninteractive apt-get "$@" </dev/null; }

get() { curl -fsSL --retry 3 --proto '=https' "$@"; }

download() {
  [ -z "$DEB" ] || return 0
  [ -n "$SIGNING_KEYS" ] || die "this installer has no signing key yet, so it cannot check a download. Nothing was changed."
  say "Getting what the installer needs"
  apt_get update -qq
  apt_get install -y -qq --no-install-recommends ca-certificates curl minisign >/dev/null
  if [ -z "$WANT" ]; then
    WANT="$(get "https://api.github.com/repos/$REPO/releases/latest" | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p' | head -n1)" ||
      die "GitHub could not be reached. Check the internet connection of this machine, then try again."
  fi
  [[ "$WANT" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || die "no release was found. Nothing was changed."
  local installed
  installed="$(dpkg-query -W -f='${Version}' workbench 2>/dev/null || true)"
  if [ -n "$installed" ] && dpkg --compare-versions "$installed" gt "${WANT/-/\~}"; then
    die "version $installed is installed, and $WANT is older. Going back could damage your projects. Nothing was changed."
  fi
  WORKDIR="$(mktemp -d)"
  trap 'rm -rf -- "${WORKDIR:?}"' EXIT
  local file="workbench_${WANT}_amd64.deb" base="https://github.com/$REPO/releases/download/v$WANT"
  say "Downloading Workbench $WANT"
  get -o "$WORKDIR/$file" "$base/$file" || die "the download failed. Nothing was changed. Try again later."
  get -o "$WORKDIR/checksums.txt" "$base/checksums.txt" || die "the download failed. Nothing was changed. Try again later."
  get -o "$WORKDIR/checksums.txt.minisig" "$base/checksums.txt.minisig" || die "version $WANT is not signed. Nothing was changed."
  verify "$WANT" "$WORKDIR" "$file"
  DEB="$WORKDIR/$file"
}

# verify VERSION FOLDER FILE: the list of checksums must be signed by the
# project for exactly this version, and the file must be the one in the list.
verify() {
  local key comment=""
  for key in $SIGNING_KEYS; do
    comment="$(minisign -V -Q -P "$key" -m "$2/checksums.txt" -x "$2/checksums.txt.minisig" 2>/dev/null)" && break
    comment=""
  done
  [ "$comment" = "workbench $1" ] || die "the signature of this download is not right. It may have been changed. Nothing was installed."
  local want got
  want="$(awk -v f="$3" '$2 == f { print $1 }' "$2/checksums.txt")"
  got="$(sha256sum "$2/$3" | cut -d' ' -f1)"
  if [ -z "$want" ] || [ "$want" != "$got" ]; then die "the download is damaged or changed. Nothing was installed. Try again."; fi
  say "The signature is right"
}

install_package() {
  local moved=""
  if [ "$PORT" != "$(current_port)" ]; then
    moved=1
    printf '# The port Workbench uses. Afterwards: sudo systemctl restart workbench\nWORKBENCH_LISTEN=:%s\n' "$PORT" > /etc/default/workbench
  fi
  say "Installing"
  [ -n "$WORKDIR" ] || apt_get update -qq || true
  # apt reads the package as an account of its own, which may not open this folder.
  [ -z "$WORKDIR" ] || chmod 0755 "$WORKDIR"
  apt_get install -y -qq --no-install-recommends "$DEB" >/dev/null || die "the package could not be installed. Your projects are safe. Read the lines above."
  if [ -n "$moved" ]; then systemctl restart workbench.service; fi
}

# addresses lists this machine's own addresses, without Docker's networks.
addresses() {
  if command -v ip >/dev/null; then
    ip -4 -o addr show scope global | awk '$2 !~ /^(docker|br-|veth)/ { sub("/.*", "", $4); print $4 }'
  else
    hostname -I | tr ' ' '\n' | grep -v : || true
  fi
}

finish() {
  local i ip
  for i in $(seq 1 30); do
    if port_busy "$PORT"; then break; fi
    sleep 1
  done
  if [ "$i" = 30 ] || ! systemctl is-active --quiet workbench.service; then
    die "Workbench did not start. Your projects are safe. See why with: sudo journalctl -u workbench -n 30"
  fi
  say "Workbench $(workbench version) is running"
  echo
  echo "  Open this address in your browser:"
  for ip in $(addresses); do
    case "$ip" in
      100.*) echo "    http://$ip:$PORT   (away from home, with Tailscale)" ;;
      *) echo "    http://$ip:$PORT   (at home)" ;;
    esac
  done
  echo
  if [ -s /var/lib/workbench/setup-code ]; then
    echo "  Setup code: $(cat /var/lib/workbench/setup-code)"
  else
    echo "  Sign in with the password you already have."
  fi
  echo
}

main() {
  parse_args "$@"
  check_system
  check_port
  download
  install_package
  finish
}

# Tests read this file with WORKBENCH_INSTALL_SOURCED=1 to call single parts.
# main runs only once the whole file has arrived.
[ "${WORKBENCH_INSTALL_SOURCED:-}" = 1 ] || main "$@"
