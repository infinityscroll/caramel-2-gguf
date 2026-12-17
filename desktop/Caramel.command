#!/bin/sh
# Start a private, loopback-only instance of the upstream speech server.
set -eu
cd "$(dirname "$0")"
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) platform=macos-arm64 ;;
  Linux-x86_64) platform=ubuntu-x64 ;;
  Linux-aarch64|Linux-arm64) platform=ubuntu-arm64 ;;
  *) echo "Use Apple Silicon or a compatible x64/ARM64 Linux system." >&2; exit 1 ;;
esac
binary="./runtime/$platform/llama-server"
if [ ! -x "$binary" ]; then
  echo "Could not start $binary. Fully extract the ZIP to a directory where programs can run." >&2
  exit 1
fi
url="http://127.0.0.1:8172"
printf '\n  Caramel-2  |  %s\n  Leave this window open. Press Ctrl+C to stop.\n\n' "$url/"
if [ "${1:-}" != "--no-browser" ] && command -v curl >/dev/null; then
  (
    for attempt in $(seq 1 90); do
      if curl --noproxy '*' -fs --max-time 2 "$url/health" >/dev/null 2>&1 &&
         curl --noproxy '*' -fs --max-time 2 "$url/" | grep -q '<title>Caramel-2'; then
        if [ "$platform" = macos-arm64 ]; then
          open "$url/" || :
        elif command -v xdg-open >/dev/null; then
          xdg-open "$url/" || :
        fi
        break
      fi
      sleep 1
    done
  ) &
fi
# Avoid oversubscribing small CPUs. llama.cpp spins briefly between operators.
threads=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)
case "$threads" in
  ''|*[!0-9]*|0) threads=2 ;;
esac
if [ "$threads" -gt 6 ]; then threads=6; fi
export LLAMA_CACHE="$PWD/runtime"
exec "$binary" --host 127.0.0.1 --port 8172 --cors-origins localhost --path editor \
  -m models/caramel-2-Q4_0.gguf -mm models/mmproj-caramel-2-Q4_0.gguf \
  -a caramel-2 -c 2048 -np 1 -t "$threads" --offline
