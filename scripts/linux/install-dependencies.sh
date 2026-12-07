#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  ca-certificates build-essential python3 pkg-config git \
  libgtk-3-0t64 libnss3 libgbm1 libasound2t64 libxss1 libxtst6 \
  libx11-xcb1 libdrm2 libxshmfence1 libsecret-1-0 libsecret-tools \
  dbus-x11 gnome-keyring xvfb xauth x11-utils openbox procps xdg-utils \
  fonts-noto-cjk fonts-liberation ruby ruby-dev rubygems fakeroot
