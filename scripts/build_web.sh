#!/usr/bin/env bash
# WASM 뷰어 빌드 → web/pkg
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
command -v wasm-pack >/dev/null || . "$HOME/.cargo/env"
# --out-dir는 크레이트 폴더 기준이다.
wasm-pack build crates/wasm_viewer --release --target web --out-dir ../../web/pkg
