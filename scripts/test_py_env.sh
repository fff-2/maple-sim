#!/usr/bin/env bash
# Python 바인딩을 새로 빌드해 임시 가상환경에서 검사한다. uv가 필요하다.
set -euo pipefail
cd "$(dirname "$0")/../crates/py_env"
out=$(mktemp -d)
trap 'rm -r "$out"' EXIT
# 폴더를 그대로 설치하면 uv가 예전 빌드를 재사용할 수 있어 wheel을 직접 만든다
uv build --quiet --wheel --out-dir "$out" .
uv run --isolated --no-project --with pytest --with "$out"/*.whl pytest -q -p no:cacheprovider tests
