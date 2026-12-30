# maple-sim

**메이플 보스 시뮬레이터.** 메이플스토리의 보스전을 2D로 옮겨 직접 플레이하거나 AI를 학습시킬 수 있다.

**[웹에서 바로 플레이하기](https://fff-2.github.io/maple-sim/)** (PC, 휴대전화, 태블릿)

첫 화면의 **AI 플레이 보기**를 누르면 강화학습으로 배운 AI가 싸우는 모습을 볼 수 있다. 화면 오른쪽에 AI의 최근 행동이 쌓인다. 기본 캐릭터로 고른 난이도에서 싸운다. 데미지 배율은 1.2배 이상이면 고른 그대로, 그보다 낮으면 1.5배를 쓴다. 1.5배의 새로운 전투 1024판에서 하드는 모두 이겼고 익스트림은 98.2%를 이겼다. 제단은 거의 쓰지 않는다. AI는 화면에 보이는 정보에 더해, 행동마다 실과 공격과 독에 언제 닿는지 시뮬레이터가 계산한 값도 받는다.

난이도는 하드와 익스트림이 있다. 익스트림은 붉은 실이 무작위로 내려오고, 독 안개의 피해가 3배, 보스와 소환수의 공격 피해가 1.5배다.

기본 캐릭터로 싸우다가 **AI에게 이어서 맡기기**(`0`)를 누르면 지금 상황 그대로 AI가 이어서 싸우고, 한 번 더 누르면 다시 넘겨받는다.

**[보스 도감](https://fff-2.github.io/maple-sim/patterns.html)**의 첫 화면에는 해골과 제단의 규칙, 페이즈별 패턴이 있고, 패턴을 이름으로 골라 움직이는 장면과 피하는 법을 볼 수 있다. 피했을 때와 맞았을 때를 비교하고, 느리게 보거나 원하는 시점부터 다시 볼 수 있다.

**[직업 도감](https://fff-2.github.io/maple-sim/jobs.html)**에는 직업마다 소개와 기본 운영, 모든 스킬의 설명과 쓰는 장면이 있다. 전투 중에도 스킬 칸에 마우스를 올리면 짧은 설명이, 일시정지 중에는 자세한 설명이 나온다.

- 보스: [진 힐라](docs/bosses/verus_hilla.md)
- 직업: [기본 캐릭터](docs/jobs/basic.md)(기본공격, 대시, 무적기), [아델](docs/jobs/adele.md)
- 구성: 순수 Rust 코어(60Hz, 결정론), 브라우저 뷰어, Python 바인딩
- AI: 신경망 1개(256×2). 브라우저 안에서 계산하며 가중치는 `web/ai/basic.bin`에 있다.

학습 코드는 이 저장소를 submodule로 쓰는 [maple-rl](https://github.com/fff-2/maple-rl)에 있다.

```bash
bash scripts/build_web.sh        # WASM 빌드 (wasm-pack 필요)
python3 scripts/serve_web.py     # http://127.0.0.1:8000
cargo test --release --workspace
bash scripts/test_py_env.sh      # Python 바인딩 검사 (uv 필요)
```

직업과 보스의 상세 내용은 [docs](docs/README.md)에, 수치는 `data/*.json`에 있다. 게임의 이미지와 음원은 쓰지 않는다. 도감 첫 화면과 직업 고르기의 그림(`web/art/`)은 생성형 AI로 만든 것이다.
