#!/usr/bin/env bash
# 리눅스와 윈도우 실행 파일을 함께 만든다. 결과: out/
# 준비 (Ubuntu 24.04): 러스트, Node 20 이상, 그리고
#   sudo apt-get install -y libwebkit2gtk-4.1-dev gcc-mingw-w64-x86-64 zip
#   rustup target add x86_64-pc-windows-gnu
# 윈도우에서 직접 빌드(확인 못 함): web 폴더에서 npm ci, node build.mjs 를 한 뒤 이 폴더에서 cargo build --release
# 구조: src/main.rs 는 창·파라미터·파일 열기, web/src 는 화면(three.js), web/dist 는 build.mjs 결과물로 실행 파일 안에 들어간다.
set -euo pipefail
cd "$(dirname "$0")"
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
WIN=x86_64-pc-windows-gnu
(cd web && npm ci --silent && node build.mjs)
cargo build --release --locked &
L=$!
cargo build --release --locked --target $WIN --target-dir target-win &
W=$!
wait $L; wait $W

rm -rf out && mkdir -p out/linux/glb-viewer out/windows/glb-viewer
for os in linux windows; do cp -r third_party out/$os/glb-viewer/licenses; done
rm out/linux/glb-viewer/licenses/WebView2Loader.txt
python3 licenses.py x86_64-unknown-linux-gnu out/linux/glb-viewer/licenses/rust.txt
python3 licenses.py $WIN out/windows/glb-viewer/licenses/rust.txt
cp target/release/glb-viewer assets/icon.png out/linux/glb-viewer/
cp docs/linux.txt out/linux/glb-viewer/README.txt
cp target-win/$WIN/release/glb-viewer.exe out/windows/glb-viewer/
cp "$(find target-win -path '*/out/x64/WebView2Loader.dll' | head -1)" out/windows/glb-viewer/
# 메모장에서 한글과 줄바꿈이 깨지지 않게 BOM 과 CRLF 로 바꾼다.
{ printf '\xef\xbb\xbf'; sed 's/$/\r/' docs/windows.txt; } > out/windows/glb-viewer/README.txt
tar -C out/linux --owner=0 --group=0 -czf out/glb-viewer-$VERSION-linux-x64.tar.gz glb-viewer
(cd out/windows && zip -qr ../glb-viewer-$VERSION-windows-x64.zip glb-viewer)
ls -l out/*.zip out/*.tar.gz
