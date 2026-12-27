#!/usr/bin/env bash
# Download a self-contained yt-dlp binary into server/bin/yt-dlp.
# Usage: npm run server:setup   (or: bash server/install-yt-dlp.sh)
# Linux builds use the standalone ELF assets, so python3 is not needed.
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p bin

OS="$(uname -s)"
ARCH="$(uname -m)"
case "$OS" in
  Linux)
    case "$ARCH" in
      x86_64|amd64) ASSET="yt-dlp_linux" ;;
      aarch64|arm64) ASSET="yt-dlp_linux_aarch64" ;;
      armv7l|armv7) ASSET="yt-dlp_linux_armv7l" ;;
      *) echo "Unsupported Linux CPU: $ARCH" >&2; exit 1 ;;
    esac
    ;;
  Darwin)
    ASSET="yt-dlp_macos"
    ;;
  *)
    echo "This script supports Linux and macOS. On Windows, download yt-dlp.exe from https://github.com/yt-dlp/yt-dlp/releases and set YT_DLP_PATH." >&2
    exit 1
    ;;
esac

URL="https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ASSET}"
echo "Downloading yt-dlp (${ASSET})..."
if command -v curl >/dev/null 2>&1; then
  curl -fL --retry 3 --max-time 180 -o "bin/yt-dlp" "$URL"
elif command -v wget >/dev/null 2>&1; then
  wget -O "bin/yt-dlp" "$URL"
else
  echo "Install curl or wget first." >&2
  exit 1
fi
chmod +x "bin/yt-dlp"
if ! "./bin/yt-dlp" --version >/dev/null 2>&1; then
  echo "yt-dlp downloaded but could not run. Check server/bin/yt-dlp." >&2
  exit 1
fi
echo "yt-dlp $(./bin/yt-dlp --version) is ready at server/bin/yt-dlp"
echo "ffmpeg is also needed. Check it with: ffmpeg -version"
