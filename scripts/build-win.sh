#!/usr/bin/env bash
# Builds the Windows installer and portable exe on Linux inside Docker (cargo-xwin + NSIS), then copies
# them to dist/. Needs Docker with buildx and the npm dependencies installed (npm ci).
# Caches (cargo registry, MSVC SDK) live in $D2DR_BUILD_CACHE, by default .build-cache/ in the repo.
set -euo pipefail

APP="$(cd "$(dirname "$0")/.." && pwd)"
CACHE="${D2DR_BUILD_CACHE:-$APP/.build-cache}"
IMAGE=d2dr-build
TARGET=x86_64-pc-windows-msvc

cd "$APP"
mkdir -p "$CACHE/cargo/registry" "$CACHE/cargo/git" "$CACHE/xwin" dist

# A dedicated builder keeps the build cache separate from other projects on the machine;
# rebuilding every time is cheap thanks to that cache and picks up Dockerfile edits.
docker buildx inspect d2dr-builder >/dev/null 2>&1 \
  || docker buildx create --name d2dr-builder --driver docker-container >/dev/null
docker buildx build --builder d2dr-builder --load -t "$IMAGE" -f docker/Dockerfile.win docker

docker run --rm \
  -v "$APP":/app \
  -v "$CACHE/cargo/registry":/usr/local/cargo/registry \
  -v "$CACHE/cargo/git":/usr/local/cargo/git \
  -v "$CACHE/xwin":/xwin-cache \
  "$IMAGE" \
  npx tauri build --runner cargo-xwin --target "$TARGET" --bundles nsis

REL="src-tauri/target/$TARGET/release"
VERSION=$(node -p "require('./package.json').version")
cp "$REL/bundle/nsis/d2dr_${VERSION}_x64-setup.exe" dist/d2dr-setup.exe
cp "$REL/d2dr.exe" dist/d2dr-portable.exe
(cd dist && sha256sum d2dr-setup.exe d2dr-portable.exe > SHA256SUMS.txt)
ls -lh dist/
