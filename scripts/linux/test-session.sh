#!/usr/bin/env bash
set -euo pipefail
if [ "$(uname -s)" != Linux ]; then
  echo 'Linux用の検証スクリプトです。' >&2
  exit 1
fi
if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]; then
  exec dbus-run-session -- bash "$0" "$@"
fi
session_dir=$(mktemp -d /tmp/msb-linux-session.XXXXXX)
export XDG_RUNTIME_DIR="$session_dir/runtime"
export XDG_DATA_HOME="$session_dir/data"
export XDG_CONFIG_HOME="$session_dir/config"
export XDG_CURRENT_DESKTOP=GNOME
export PLAYWRIGHT_LEGACY_SCREENSHOT=1
mkdir -p "$XDG_RUNTIME_DIR" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME"
chmod 700 "$XDG_RUNTIME_DIR"
display_pid=''
window_manager_pid=''
cleanup() {
  if [ -n "$window_manager_pid" ]; then kill "$window_manager_pid" 2>/dev/null || true; fi
  if [ -n "$display_pid" ]; then kill "$display_pid" 2>/dev/null || true; fi
  rm -rf "$session_dir"
}
trap cleanup EXIT
if [ -z "${DISPLAY:-}" ]; then
  export DISPLAY=:99
  Xvfb "$DISPLAY" -screen 0 1920x1080x24 -nolisten tcp >"$session_dir/xvfb.log" 2>&1 &
  display_pid=$!
  for attempt in $(seq 1 50); do
    if xdpyinfo >/dev/null 2>&1; then break; fi
    sleep 0.1
  done
  xdpyinfo >/dev/null
  openbox --sm-disable >"$session_dir/openbox.log" 2>&1 &
  window_manager_pid=$!
  for attempt in $(seq 1 50); do
    if xprop -root _NET_SUPPORTING_WM_CHECK 2>/dev/null | grep -q 'window id'; then break; fi
    sleep 0.1
  done
fi
# This keyring and its password are disposable fixtures, separate from user data.
printf '%s' 'msb-disposable-linux-test-key' | gnome-keyring-daemon --unlock --components=secrets >"$session_dir/keyring.log" 2>&1
if [ "${1:-}" = --installed ]; then
  node scripts/linux/smoke-installed.js "$2" "${@:3}"
  exit
fi
npm run check
npm test
npm run test:e2e -- "$@"
