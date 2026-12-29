#!/usr/bin/env bash
# Python 바인딩을 임시 가상환경에 설치해 검사한다. uv가 필요하다.
set -euo pipefail
cd "$(dirname "$0")/../crates/py_env"
uv run --isolated --no-project --with pytest --with numpy --reinstall-package maple-sim --with . \
  pytest -q -p no:cacheprovider tests
