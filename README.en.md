# maple-sim

[한국어](README.md) · English · [日本語](README.ja.md)

A 2D simulator of MapleStory boss fights. Right now you can fight Verus Hilla. Play it yourself, or watch an AI trained with reinforcement learning fight her.

**[Play it here](https://fff-2.github.io/maple-sim/?lang=en)** · [Boss guide](https://fff-2.github.io/maple-sim/patterns.html?lang=en) · [Class guide](https://fff-2.github.io/maple-sim/jobs.html?lang=en) · [About the AI](https://fff-2.github.io/maple-sim/ai.html?lang=en)

[![The AI fighting Verus Hilla](docs/images/battle.webp)](https://fff-2.github.io/maple-sim/?lang=en)

It runs in your browser with nothing to install. It's available in Korean, English and Japanese. It works on phones too, and starts in landscape. Press **Rotate** if you'd rather play in portrait. You can move and resize the buttons under **Buttons** in the settings. The Basic Character is the only class you can pick for now. Adele is still in the works.

If you're new, start with `Tutorial` on the first screen. In seven short steps, you try everything from moving and dodging to clearing an altar. There are three difficulties, Easy, Hard and Extreme, and it's set to Easy at first.

To see the AI fight, press `Watch the AI` on the first screen. If you're playing, press `0` and the AI takes over on the spot. Press it again to take control back. The win chance above the boss's HP bar is the chance of winning if the AI takes over from that moment.

## Controls

| Key | Action |
| --- | --- |
| ← → | Move |
| ↓ | Crouch |
| Space | Jump (again in midair to flash jump) |
| ↑ + Space | Up jump (in midair) |
| R | Attack |
| Shift | Dash |
| E | Invincibility |
| N | Clear the altar (mash or hold) |

You can change the keys in the settings.

## Rules

Kill the boss within the 10-minute time limit.

You have 5 lives, shown as skulls. Red threads drop from the ceiling, and each time one hits you, a green skull turns red. Run out of green skulls and you lose. If your HP hits 0, you also lose a green skull, then revive.

Soul Split comes every 60 seconds and takes your red skulls away. Clear an altar before then and all your red skulls turn green again, and your HP refills. Altars only show up after threads hit you. With 5 skulls, it takes 3 hits.

The [boss guide](https://fff-2.github.io/maple-sim/patterns.html?lang=en) has animations showing how to dodge each pattern. The exact numbers are in the [docs](docs/en/README.md).

## AI win rate

| Damage multiplier | Easy | Hard | Extreme |
| --- | --- | --- | --- |
| 1.5x | 100% | 100% | 99.8% |
| 1.2x | 100% | 99.9% | 98.9% |
| 1.1x | 99.8% | 18.6% | 4.1% |

Each number is from 1,024 fights that weren't used in training (512 for 1.1x).

A higher damage multiplier makes the fight easier. If you never stop attacking, the kill takes 390 seconds at 1.5x and 585 seconds at 1x. Easy has no poison mist, and you can use Invincibility every 10 seconds. On Extreme, the threads drop at random, and the poison and attacks hurt more. The AI plays at whatever multiplier you pick. On Hard and Extreme it often runs out of time and loses at 1.1x, and at 1x it has never won, even on Easy. Around 1.1x, the win chance on screen reads lower than the real one. It isn't shown on Easy.

The AI does get a bit more information than you do. For each action, the simulator tells it when that action would get it hit. The training code and experiment notes are in [maple-rl](https://github.com/fff-2/maple-rl/blob/main/README.en.md).

## Build it yourself

You need Rust, [wasm-pack](https://wasm-bindgen.github.io/wasm-pack/) and Python 3.

```bash
bash scripts/build_web.sh
python3 scripts/serve_web.py     # http://127.0.0.1:8000
```

To run the tests:

```bash
cargo test --release --workspace
bash scripts/test_py_env.sh      # Python bindings, needs uv
```

## Folders

| Folder | What's in it |
| --- | --- |
| `crates/sim_core` | Game rules (Rust, 60Hz) |
| `crates/wasm_viewer`, `web` | Web pages |
| `crates/py_env` | Python bindings for training |
| `data` | Class and boss numbers |
| `docs` | Class and boss docs |

No images or audio from the game are used. The fight is drawn in code. The pictures in the guides and on the class select screen were made with generative AI.
