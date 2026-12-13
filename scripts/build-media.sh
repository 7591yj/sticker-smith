#!/usr/bin/env bash
# Build the two redistributable tools separately from the host's test fixture encoder.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
prefix="$root/dist/media"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"
jobs="${JOBS:-4}"
if [[ "$(uname -s)" == Darwin ]]; then
  export MACOSX_DEPLOYMENT_TARGET=26.0
fi
vpx_flags=()
ff_flags=()
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) vpx_flags+=(--target=arm64-darwin23-gcc) ;;
  Darwin-x86_64) vpx_flags+=(--target=x86_64-darwin23-gcc) ;;
  MINGW*|MSYS*) vpx_flags+=(--target=x86_64-win64-gcc); ff_flags+=(--extra-ldflags=-static) ;;
esac

fetch() {
  local url="$1" checksum="$2"
  curl -fLsS --retry 3 "$url" -o source.tar.gz
  if command -v sha256sum >/dev/null; then
    echo "$checksum  source.tar.gz" | sha256sum -c -
  else
    echo "$checksum  source.tar.gz" | shasum -a 256 -c -
  fi
  tar xzf source.tar.gz
}

fetch https://codeload.github.com/webmproject/libvpx/tar.gz/refs/tags/v1.17.0 \
  1020f184046187baa2985dbde38e0691f49c44088bca7a1842b0236c6081dc0a
fetch https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/refs/tags/n9.0.2 \
  6e374ed621e48faa40639307dff48ba6fe574a509977956d2cce9669b7cc27e9

cd libvpx-1.17.0
./configure --prefix="$prefix" --disable-shared --enable-static --disable-tools \
  --disable-examples --disable-unit-tests --disable-docs ${vpx_flags[@]+"${vpx_flags[@]}"}
make -j"$jobs" install

cd ../FFmpeg-n9.0.2
export PKG_CONFIG_PATH="$prefix/lib/pkgconfig"
./configure --prefix="$prefix" --disable-autodetect --enable-zlib --enable-libvpx \
  --disable-shared --enable-static --disable-debug --disable-doc --disable-network --disable-ffplay \
  --disable-encoders --enable-encoder=libvpx_vp9,png,rawvideo,wrapped_avframe \
  --disable-muxers --enable-muxer=webm,image2pipe,rawvideo,null --disable-devices \
  --disable-filters --enable-filter=scale,format,pad,setsar,fps,trim,atrim,transpose,hflip,vflip,rotate,alphaextract,select,tile \
  --disable-protocols --enable-protocol=file,pipe ${ff_flags[@]+"${ff_flags[@]}"}
grep -q '^#define CONFIG_LIBVPX_VP9_ENCODER 1' config_components.h
grep -q '^#define CONFIG_SELECT_FILTER 1' config_components.h
grep -q '^#define CONFIG_TILE_FILTER 1' config_components.h
make -j"$jobs" install-progs
mkdir -p "$prefix/licenses"
cp COPYING.LGPLv2.1 LICENSE.md ../libvpx-1.17.0/{LICENSE,PATENTS} "$prefix/licenses/"
