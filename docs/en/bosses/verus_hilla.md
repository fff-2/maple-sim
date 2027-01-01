# Verus Hilla

[한국어](../../bosses/verus_hilla.md) · English · [日本語](../../ja/bosses/verus_hilla.md)

This fight comes down to two things: dodge the red threads to keep your skulls, and clear the altar before Soul Split. You can watch the patterns in motion in the [boss guide](https://fff-2.github.io/maple-sim/patterns.html?lang=en).

The tables below are for Hard. What changes on [Easy](#easy-mode) and [Extreme](#extreme-mode) is listed separately.

## Basics
<!-- 표:boss -->
| Item | Value |
| --- | --- |
| HP | 9500 |
| Time limit | 600s |
| Map width | 1792px |
| Phase changes at (HP) | 75%/50%/25% |
| Bind resistance | 90s |
| Skulls | 5 |
| Red threads | Tell 1.32s, active 0.18s, stun 1.63s |
| Soul fragments | 3 appear 3.87s after a thread hits you, 30% each |
| Soul Split interval | Every 60s |
| Altar | Press 15 times to clear, disappears after 15s, restores 100% HP, then no HP loss for 6s |
| Poison mist | Every 9.5s, lasts 7.67s, 10% per second |
<!-- /표 -->

## Skulls and Soul Split

Your 5 skulls are your lives. When a red thread from the ceiling hits you, one green skull turns red and a candle lights up. When you have no green skulls left, you lose right away.

If your HP hits 0, you lose one green skull and revive on the spot with full HP. Your red skulls, the candles and the altar stay as they were. If that was your last green skull, you lose.

Soul Split takes your red skulls away for good. The lit candles and the altar go too. She vanishes for about 4.8 seconds, and she's immune to damage for about 2.4 seconds after she comes back.

### Altar

An altar appears somewhere random on the map once the lit candles reach half of your remaining skulls, rounded up. Clearing it does this:

- All your red skulls turn green again.
- Your HP refills. There's no other way to heal.
- You lose no HP for 6 seconds. You still get stunned and knocked back, and threads still turn your skulls red.
- You deal 1.15x damage for 5 seconds.

As long as you're standing on the altar, you can press the key even while stunned or attacking. You can't in midair or while reviving.

The altar disappears after 15 seconds, or if she touches it. It comes back somewhere else 0.5 seconds later, and your presses start over from zero.

## Patterns

When you're in range, she picks from the attacks that are off cooldown. If nothing can reach you, she usually teleports.

<!-- 표:patterns -->
| Pattern | Phase | Damage | Tell | Active | Stun | Cooldown | Range (px, + is in front of her) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Forward Slash | 1 | 10% | 1.23s | 0.2s | 0.3s | 9.2s | 0 to 420, height 170 |
| Downward Slash | 1 | 20% | 0.9s | 0.13s | 0.4s | 14.2s | -110 to 290, height 260 |
| Bind | All | 10% | 0.83s | 0.5s | 4s | 4.6s | 0 to 600, height 130 |
| Bind and Scythe Swing (follow-up) | All | 10% | 1.57s | 0.17s | 0.5s | - | 0 to 640, height 200 |
| Green Bone Wave | 2-4 | 50% | 2.67s | 0.4s | 0.4s | 33.8s | 260 to 900, height 140→480<br>-900 to 50, height 480→140 |
| Purple Bone Wave | 2-4 | 50% | 2.45s | 0.6s | 0.4s | 6.4s | -50 to 900, height 480→90<br>-900 to -250, height 90→400 |
| Spinning Slash | 2-4 | 10%, projectile 30% | 1.4s | 0.4s | 0.3s | 2.9s | -412 to 412, height 150 |
| Teleport | All | - | 1.1s | 0.02s | - | 5.3s | - |
| Summon Greed Echo | All | - | 1.5s | 0.02s | - | 65s | - |
| Summon Greed Echo (follow-up) | All | - | 2s | 0.02s | - | - | - |
| Summon Lotus | 3-4 | - | 1.25s | 0.02s | - | 190s | - |
| Summon Damien | 4 | - | 1.25s | 0.02s | - | 190s | - |
<!-- /표 -->

### How to dodge

- Forward Slash: it only hits in front, so go past her and get behind her.
- Downward Slash: dash behind her. It also hits right behind her, so go a little farther.
- Bind: dash behind her. If it hits, you're bound for about 4 seconds. Even if you dodge it, the scythe swing comes next, so it's best to stay behind her until that's over.
- Green Bone Wave: it gets taller the farther out it goes. Right in front of her is safe. Behind her you get hit even up close.
- Purple Bone Wave: it gets shorter the farther out it goes. Stay close behind her.
- Spinning Slash: back off until the scythe can't reach you. Crouch under the flying skulls or jump over them.

## Adds
<!-- 표:minions -->
| Add | Stays for | Pattern | Damage | Tell | Range (px) |
| --- | --- | --- | --- | --- | --- |
| Greed Echo | Until killed | Greed Echo Attack | 20% | 0.7s | -139 to 139, height 150 |
| Lotus | 19s | Lotus: Super Knockback | 20% | 1.47s | -240 to 240, height 170 |
| Lotus | 19s | Lotus: Beam | 20% | 0.7s | 0 to 400, height 110 |
| Lotus | 19s | Lotus: Teleport | - | 0.5s | - |
| Damien | 20.5s | Damien: Charge | 20% | 1s | -30 to 90, height 130 |
| Damien | 20.5s | Damien: Dive | 10% | 0.83s | -110 to 110, height 140 |
<!-- /표 -->

- Greed Echoes spawn in pairs. Each one revives 12 seconds after you down it, up to 2 times. Touching a downed one costs you 10% HP.
- You can't kill Lotus or Damien (Necro Lotus and Necro Damien in the game). They leave after a while.
- Attacks from adds don't stun, so they won't interrupt your attack. The only one that knocks you back is Lotus's Super Knockback.

## Poison mist

One mist in five spawns right on top of you. The rest spawn anywhere on the map, sometimes by the walls or in midair.

## Easy mode

If Hard is too much, start here. Three things change from Hard:

- Poison mist doesn't appear.
- Touching a downed Greed Echo does no damage.
- The Basic Character's Invincibility cooldown drops from 60 seconds to 10.

Threads, skulls, Soul Split and her attacks are the same as on Hard. Invincibility lasts 2 seconds, long enough to block a whole volley of threads. You can't use it once a thread has hit you or you're bound, so press it before that.

## Extreme mode

You can pick it in the settings on the web. It isn't a copy of an Extreme Verus Hilla from the real game. It's Hard with these changes:

- Red threads drop at random instead of in a set order.
- Poison mist goes from 10% to 30% per second.
- Touching a downed Greed Echo costs 20% instead of 10%.
- Attacks from her and her adds, projectiles and soul fragments deal 1.5x damage. In the tables, 10% becomes 15%, 20% becomes 30%, 30% becomes 45% and 50% becomes 75%.

## Binding her

While she's bound, her patterns stop, and any threads and mist already out disappear. Skulls and soul fragments already in the air keep coming. The adds and the Soul Split timer don't stop either.

## Estimates

I couldn't find exact values for these, so they're estimates: how long her bind lasts, how far the waves reach off screen, attack heights, knockback, the finer details of what Lotus and Damien do, and how long the altar stays up.
