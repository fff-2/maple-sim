// 쉬운 연습 상대. 튜토리얼의 마지막 단계와 봇전의 쉬움이 쓴다. 화면의 상태만 보고 버튼을 고르며 규칙에는 손대지 않는다.
import { BUTTON } from './duel-input.js';

const { left, right, attack, heavy, dash, guard, again } = BUTTON;

/** 기본공격과 강공격이 닿는 거리(238, 198)보다 조금 안쪽 */
const REACH = 228;
const HEAVY_REACH = 185;
/** 상대를 보고 움직이기까지의 프레임 */
const LATE = 15;
/** 상대가 이만큼 쉬면 되풀이하던 공격을 잊는다 */
const FORGET = 150;

/** 씨앗이 같으면 같은 수를 내는 난수(mulberry32). 0 이상 1 미만 */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
/** a 이상 b 이하의 정수 */
export const between = (rand, a, b) => a + Math.floor(rand() * (b - a + 1));

/** i가 본 상대의 자리. to는 상대 쪽, turned는 상대에게 등을 보이고 있는지 */
export function sight(snap, i) {
  const [me, foe] = [snap.players[i], snap.players[1 - i]];
  const gap = foe.x - me.x;
  const [to, away] = gap >= 0 ? [right, left] : [left, right];
  return { me, foe, far: Math.abs(gap), to, away, turned: gap * me.facing < 0 };
}
export const isFree = (snap, i) => !snap.players[i].act && !snap.players[i].stun && snap.players[i].grounded;

/** 떼었다 다시 눌러야 나가는 버튼 */
const PRESSED = attack | heavy | dash;

export class Spar {
  constructor(rules, seat, seed) {
    this.skills = rules.class.skills.map((s) => s.id);
    this.seat = seat;
    this.rand = rng(seed);
    this.reset();
  }

  reset() {
    this.seen = [];
    this.last = 0;
    this.set('rest', 20);
    /** 상대가 되풀이하는 공격과 횟수, 그 뒤로 쉰 시간 */
    this.habit = { id: null, times: 0, quiet: 0 };
    /** 이어서 막은 횟수와 마지막으로 막은 뒤의 시간 */
    this.blocks = { times: 0, since: 0, pips: null };
    this.old = {};
    this.react = null;
    this.wary = false;
    this.downed = this.pressed = false;
  }

  buttons(snap) {
    if (snap.phase === 'done') return again;
    if (snap.phase !== 'fight') {
      this.reset();
      return 0;
    }
    const wanted = this.choose(snap);
    this.last = wanted & ~(this.last & PRESSED); // 공격과 대시는 떼었다 눌러야 나간다
    return this.last;
  }

  chance(p) {
    return this.rand() < p;
  }

  set(plan, keep) {
    Object.assign(this, { plan, keep });
    return 0;
  }

  /** 공격을 시작한다. two는 2타까지 이어 친다. */
  begin(plan, face) {
    this.set(plan, 40);
    return face | (plan === 'heavy' ? heavy : attack);
  }

  repeats(id) {
    return this.habit.id === id && this.habit.times >= 2;
  }

  /** LATE 프레임 전의 상대를 보고, 무엇을 되풀이하는지와 대응할지를 정한다. */
  watch(snap) {
    const { act } = snap.players[1 - this.seat];
    this.seen.push({ id: act && this.skills[act.skill], phase: act?.phase });
    const see = this.seen.length > LATE ? this.seen.shift() : this.seen[0];
    const { habit, old } = this;
    this.old = see;
    habit.quiet++;
    if (habit.quiet > FORGET) habit.times = 0;
    if (!see.id || (see.id === old.id && see.phase === old.phase)) return see;
    const swings = see.id === 'attack' || see.id === 'heavy';
    if (swings && see.phase === 'startup') {
      Object.assign(habit, { times: habit.id === see.id ? habit.times + 1 : 1, id: see.id, quiet: 0 });
      // 되풀이하는 것을 알아도 늘 막지는 못한다
      this.wary = this.chance(0.9);
      // 강공격은 가끔 끊고, 되풀이하면 대개 끊는다
      this.react = see.id === 'heavy' && this.chance(this.repeats('heavy') ? 0.9 : 0.4) ? 'stop' : null;
    }
    // 헛친 틈도 가끔만 친다
    if (swings && see.phase === 'recovery' && !this.blocks.times && this.chance(this.repeats(see.id) ? 0.8 : 0.2)) this.react = 'punish';
    return see;
  }

  /** 막은 횟수를 센다. 두 번 다 막았거나, 한 번 막고 2타가 오지 않으면 반격할 때다. */
  countBlocks(pips) {
    const { blocks } = this;
    if (pips < blocks.pips) Object.assign(blocks, { times: blocks.times + 1, since: 0 });
    blocks.pips = pips;
    if (!blocks.times) return false;
    blocks.since++;
    if (blocks.times === 1 && blocks.since < (this.repeats('attack') ? 34 : 20)) return false;
    blocks.times = 0;
    return this.chance(this.repeats('attack') ? 0.85 : 0.35);
  }

  choose(snap) {
    const { seat } = this;
    const see = this.watch(snap);
    const at = sight(snap, seat);
    const face = at.turned ? at.to : 0;
    const counter = this.countBlocks(snap.pips[seat]);

    if (snap.down[seat]) return this.lie(snap.down[seat]);
    if (this.downed) {
      this.downed = false;
      if (this.plan === 'roll') return dash;
      if (this.plan === 'two') return face | attack;
    }
    if (snap.chain[seat]) return this.plan === 'two' ? attack : 0;

    if (counter) this.set('chase', 34);
    if (this.plan === 'chase' && this.keep-- > 0) {
      if (!isFree(snap, seat)) return 0; // 막기를 떼야 움직일 수 있다
      return at.far > REACH || at.turned ? at.to : this.begin('two', 0);
    }
    const free = isFree(snap, seat);
    if (this.react === 'punish' && see.id === this.habit.id && at.far < 290) {
      this.react = null;
      return this.set('chase', 30);
    }
    if (this.react === 'stop' && see.id === 'heavy' && free && at.far < REACH) {
      this.react = null;
      return this.begin('two', face);
    }
    // 기본공격만 이어 하는 상대는 막으며 기다린다
    if (this.wary && this.repeats('attack') && at.far < REACH + 20 && snap.pips[seat] && (free || this.plan === 'guard')) this.set('guard', 10);

    if (!snap.down[1 - seat]) this.pressed = false;
    else if (!this.pressed && free) {
      this.pressed = true;
      const r = this.rand();
      if (r < 0.25) return this.begin('two', face);
      if (r < 0.35 && at.far < HEAVY_REACH) return this.begin('heavy', face);
      this.set(r < 0.6 ? 'guard' : 'rest', 40);
    }
    if (this.keep-- > 0) {
      if (this.plan === 'guard') return guard;
      return this.plan === 'near' && (at.far > 205 || at.turned) ? at.to : 0;
    }
    return free ? this.next(at, face) : 0;
  }

  /** 쓰러져 있는 동안. 일어나기 직전에 할 것을 정하며, 같은 공격만 하는 상대에게는 그것을 이기는 쪽을 자주 고른다. */
  lie(left) {
    this.downed = true;
    if (left === 3) {
      const r = this.rand();
      if (this.repeats('heavy')) this.set(r < 0.75 ? 'two' : 'rest', 30);
      else if (r < (this.repeats('attack') ? 0.8 : 0.45)) this.set('guard', 40);
      else this.set(r < 0.85 ? 'roll' : 'rest', 20);
    }
    return left <= 3 && this.plan === 'guard' ? guard : 0;
  }

  /** 행동 하나가 끝나면 한 번 쉬고 다음 것을 고른다. */
  next(at, face) {
    if (this.plan !== 'rest' && this.plan !== 'near') return this.set('rest', between(this.rand, 24, 52));
    if (at.far > REACH || at.turned) {
      this.set('near', 24);
      return at.to;
    }
    const r = this.rand();
    if (r < 0.25) return this.begin('one', face);
    if (r < 0.58) return this.begin('two', face);
    if (r < 0.78 && at.far < HEAVY_REACH + 10) return this.begin('heavy', face);
    this.set('guard', between(this.rand, 30, 50));
    return guard;
  }
}
