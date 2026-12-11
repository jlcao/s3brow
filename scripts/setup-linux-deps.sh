#!/bin/bash
# S3Brow 在统信 UOS / Debian / Ubuntu 上的运行依赖安装脚本
# 用法：sudo bash scripts/setup-linux-deps.sh
# 说明：Electron/Chromium 运行时依赖这些系统库；业务代码本身没有原生模块。
set -e

if ! command -v apt >/dev/null 2>&1; then
  echo "未检测到 apt，请按发行版手动安装 GTK3 / NSS / ALSA / GBM / X11 相关库。"
  exit 1
fi

echo "即将安装 Electron 运行依赖，需要 sudo 权限。"
sudo apt update
sudo apt install -y \
  libgtk-3-0 \
  libnss3 \
  libnspr4 \
  libasound2 \
  libgbm1 \
  libxss1 \
  libxtst6 \
  libatk1.0-0 \
  libatk-bridge2.0-0 \
  libcups2 \
  libdrm2 \
  libxkbcommon0 \
  libpango-1.0-0 \
  libcairo2 \
  libxcomposite1 \
  libxdamage1 \
  libxrandr2 \
  libxfixes3 \
  libexpat1 \
  libdbus-1-3 \
  libglib2.0-0 \
  libuuid1 \
  fonts-noto-cjk

echo "依赖安装完成。"
echo "安装应用：sudo dpkg -i dist/*.deb && sudo apt -f install"
echo "若个别包名与系统不一致，请按 apt 提示调整。"
