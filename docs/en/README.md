# Docs

[한국어](../README.md) · English · [日本語](../ja/README.md)

- [Verus Hilla](bosses/verus_hilla.md): skulls and the altar, pattern numbers and how to dodge, Easy and Extreme
- [Basic Character](jobs/basic.md): skills and controls
- [Adele](jobs/adele.md): skills, sequence, how to play her (you can't pick her on the web yet)
- [1v1 Duel](duel.md): rules and move numbers

For animated demos, see the [boss guide](https://fff-2.github.io/maple-sim/patterns.html?lang=en) and the [class guide](https://fff-2.github.io/maple-sim/jobs.html?lang=en) on the web.

## Shared rules

- One second is 60 frames, and all timing is counted in frames.
- There are no crits and no damage range. The same seed and the same inputs always give the same result.
- The AI picks an action 15 times a second.

## Boss fight rules

- At 1x damage, attacking nonstop kills the boss in 585 seconds. That's the same for every class. The time limit is 600 seconds.
- The AI picks one of 27 actions. It can't pick actions its class doesn't have. The AI on the web now was trained when there were 15 actions.

## Changing the numbers

The tables in these docs are generated from `data/*.json`. If you edit the JSON, run `python3 scripts/build_docs.py`. It updates the tables in Korean, English and Japanese. The translated words in the tables come from `scripts/docs_words.py` and `web/i18n/names-*.js`. Edit the text outside the tables by hand, in each language.
