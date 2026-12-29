# maple-sim

진 힐라 × 아델을 추상화한 2D 보스전 시뮬레이터. 순수 Rust 코어(60Hz, 결정론)와 브라우저 뷰어로 되어 있다.
학습 코드는 이 저장소를 submodule로 쓰는 [maple-rl](https://github.com/fff-2/maple-rl)에 있다.

```bash
bash scripts/build_web.sh        # WASM 빌드 (wasm-pack 필요)
python3 scripts/serve_web.py     # http://127.0.0.1:8000
cargo test --release --workspace
bash scripts/test_py_env.sh       # Python 바인딩 검사 (uv 필요)
```

규칙과 수치의 출처는 `CLAUDE.md`와 `data/*.json`의 `_notes`에 있다. 게임의 이미지와 음원은 쓰지 않는다.
