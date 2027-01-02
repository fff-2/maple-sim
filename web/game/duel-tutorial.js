// 대전 튜토리얼: 상황을 하나씩 만들어 해 보게 한다. 규칙은 DuelSim만 알고, 여기서는 상대의 버튼을 대신 누르며 해냈는지를 상태와 사건으로 본다.
// 화면은 모른다 (duel.js가 보여 준다). tests/duel-tutorial.mjs가 단계마다 통과할 수 있는지 확인한다.
import { t } from '../i18n/lang.js';
import { BUTTON } from './duel-input.js';
import { between, isFree, rng, sight, Spar } from './duel-spar.js';

const { left, right, down, jump, attack, heavy, dash, guard } = BUTTON;
/** 떼었다 다시 눌러야 나가는 버튼 */
const PRESSED = jump | attack | heavy | dash;

/** 해낸 뒤와 실패한 뒤, 다음 시도까지의 틱 */
const PRAISE = 50;
const AGAIN = 80;
/** 쓰러진 장면은 글을 읽도록 잠깐 멈춘 채로 연다. 처음 보는 상황이면 더 길다 */
const READ = 30;
const READ_NEW = 80;
/** 라운드의 시간이 이만큼 남으면 말없이 장면을 새로 만든다 */
const LATE = 120;
/** 이만큼 이어서 실패하거나 해내지 못한 채 이만큼 지나면 건너뛰기를 권한다 */
const MANY = 5;
const LONG = 45 * 60;

/** 되받아치기를 가르치는 거리. 약 185보다 멀리서 치면 막은 쪽이 밀려나 반격이 닿지 않는다 */
const CLOSE = 170;

/** 1타가 닿은 뒤 2타까지의 틱. 더 빠르면 1타만 막고 손을 떼도 굳어 있는 동안 저절로 막힌다 */
const SECOND = 12;

const EAGER = t('먼저 치지 마세요. 상대가 올 때까지 기다리세요.');
const MASHING = t('손을 떼고 기다리세요. 계속 공격하면 상대가 오지 않습니다.');
const FAR = t('너무 멉니다. 더 다가가세요.');

const good = (say = t('좋습니다.'), rest = PRAISE) => ({ end: 'good', say, rest });
const bad = (say) => ({ end: 'bad', say, rest: AGAIN });
/** 실패로 세지 않고 다시 한다 */
const retry = (say) => ({ end: 'retry', say, rest: AGAIN });

// ── 상대 인형 ──

const swings = (p) => ['attack', 'follow', 'heavy'].includes(p.act?.id);
const doing = (p, id, phase) => p.act?.id === id && p.act.phase === phase;
const has = (s, kind, who, skill) => s.now.some((e) => e.kind === kind && e.who === who && (!skill || e.skill === skill));
const gap = (s) => sight(s, 1).far;

/** d 안까지 걸어와 나를 바라본다. 다 왔으면 0 */
function near(s, d) {
  const { far, to, turned } = sight(s, 1);
  return far > d || turned ? to : 0;
}

/** d까지 다가와, 내가 잠시 공격을 쉬면 `begin`을 누른다. 연타하는 동안은 오지 않고 막는다. */
function wait(m, s, d, begin) {
  m.wait ??= m.fresh ? 130 : between(m.rand, 30, 90);
  m.calm = swings(s.players[0]) ? 0 : (m.calm ?? 0) + 1;
  if (!m.calm && gap(s) < 330) m.shield = 26;
  if (m.shield-- > 0) return guard;
  if (m.t < m.wait) return 0;
  m.mash = m.calm < 22 ? (m.mash ?? 0) + 1 : 0;
  if (m.mash) return 0;
  const walk = near(s, d);
  if (walk || !isFree(s, 1)) return walk;
  m.go = m.t;
  return begin;
}

/** 다가와서 1타, 닿거나 막히면 조금 뒤 2타 */
function oneTwo(m, s) {
  if (m.go === undefined) return wait(m, s, CLOSE, attack);
  if (s.chain[1]) m.ready = (m.ready ?? 0) + 1;
  return m.ready === SECOND ? attack : 0;
}

/** 상대가 오기 전에 먼저 쳤을 때 */
function tooSoon(m, s) {
  if (m.go !== undefined) return null;
  if (has(s, 'hit', 1)) return bad(EAGER);
  return has(s, 'block', 1) ? { say: EAGER } : null;
}
/** 상대가 하던 공격이 이번 틱에 끝났는지 */
const passed = (m, s, before) => m.go !== undefined && before.players[1].act?.phase === 'active' && s.players[1].act?.phase !== 'active';

// ── 단계 ──

/** 세 번 이어서 실패하면 느리게 */
const slowly = (m) => (m.fails >= 3 ? 0.6 : 1);

/**
 * 단계. 나는 늘 왼쪽(0번)이다.
 *   gap: 시작하는 거리, need: 해낼 횟수, deck: 해낼 때마다 바뀌는 상황(있으면 그 수만큼 해낸다), shuffle: 상황을 섞는다
 *   setup: 'downed' 내가 쓰러지는 순간부터, 'downs' 상대가 쓰러지는 순간부터
 *   brief(m): 상황마다 다른 글과 키,  speed(m): 빠르기
 *   foe(m, s): 상대의 버튼,  freeze(m, s): 멈추고 가르칠 때 { press: 누를 것, not: 떼야 할 것, keys: 보일 키(없으면 press), say }
 *   watch(m, s, before): good, bad, retry 또는 바꿀 글 { say }
 * m은 시도 하나의 기억이다. t 지난 틱, kind 지금 상황, done 해낸 수, fails 이어서 실패한 수, fresh 아직 해내지 못한 첫 시도.
 */
export const LESSONS = [
  {
    id: 'string',
    name: t('이어 치기'),
    gap: 420,
    need: 2,
    say: t('다가가서 기본공격을 누르세요. 맞으면 한 번 더 누르세요.'),
    keys: ['left', 'right', 'attack'],
    speed: slowly,
    foe: (m, s) => near(s, 420),
    watch(m, s, before) {
      if (has(s, 'hit', 1, 'follow')) return good(t('쓰러뜨렸습니다.'));
      if (has(s, 'hit', 1, 'heavy')) return retry(t('강공격입니다. 이번에는 기본공격으로 하세요.'));
      if (has(s, 'hit', 1)) m.hit = m.t;
      if (m.t - m.hit > 45) return bad(t('맞으면 바로 한 번 더 누르세요.'));
      const missed = m.hit === undefined && swings(before.players[0]) && !s.players[0].act;
      return missed && { say: FAR };
    },
  },
  {
    id: 'guard',
    name: t('막기'),
    gap: 330,
    need: 2,
    say: t('상대가 다가오면 막기를 누르고 계세요. 두 번 다 막아야 합니다.'),
    keys: ['guard'],
    foe: oneTwo,
    freeze: (m, s) => m.t > m.wait && !(m.shield > 0) && gap(s) < 240 && { press: guard, say: t('지금 막기를 누르고 계세요.') },
    watch(m, s) {
      if (has(s, 'hit', 0)) return bad(m.one ? t('너무 빨리 뗐습니다. 두 번 다 막으세요.') : t('맞기 전에 막기를 누르고 계세요.'));
      if (has(s, 'block', 0, 'attack')) m.one = true;
      if (has(s, 'block', 0, 'follow')) return m.done ? good(t('막기는 세 번까지 됩니다. 2초마다 한 번씩 돌아옵니다.'), 150) : good(t('막았습니다.'));
      if (m.go !== undefined && has(s, 'hit', 1)) return retry(t('이번에는 치지 말고 막으세요.'));
      if (m.go !== undefined && isFree(s, 1)) return retry(t('너무 멀어서 상대가 헛쳤습니다. 자리에서 막으세요.'));
      return tooSoon(m, s);
    },
  },
  {
    id: 'punish',
    name: t('막고 반격'),
    gap: 330,
    need: 2,
    say: t('두 번 다 막은 다음, 막기를 떼고 기본공격을 누르세요.'),
    keys: ['guard', 'attack'],
    foe: oneTwo,
    freeze: (m) => m.t - m.both === 18 && { press: attack, not: guard, say: t('지금 막기를 떼고 기본공격을 누르세요.') },
    watch(m, s, before) {
      if (has(s, 'hit', 0)) return bad(m.one ? t('너무 빨리 뗐습니다. 두 번 다 막으세요.') : t('맞기 전에 막기를 누르고 계세요.'));
      if (has(s, 'block', 0, 'attack')) m.one = true;
      if (has(s, 'block', 0, 'follow')) m.both = m.t;
      if (m.go !== undefined && has(s, 'hit', 1)) {
        return m.both && before.players[1].act?.id === 'follow' ? good(t('반격했습니다.')) : bad(t('두 번 다 막은 다음에 치세요.'));
      }
      if (m.both && m.edge & attack && m.buttons & guard) m.held = true;
      if (m.both && isFree(s, 1)) return bad(m.held ? t('막기를 떼야 기본공격이 나갑니다.') : t('늦었습니다. 두 번째를 막으면 바로 막기를 떼고 누르세요.'));
      if (m.go !== undefined && isFree(s, 1)) return retry(t('너무 멀어서 상대가 헛쳤습니다. 자리에서 막으세요.'));
      return tooSoon(m, s);
    },
  },
  {
    id: 'break',
    name: t('막기 뚫기'),
    gap: 320,
    need: 2,
    say: t('상대가 계속 막습니다. 가까이 가서 강공격을 누르세요.'),
    keys: ['left', 'right', 'heavy'],
    foe: () => guard,
    watch(m, s, before) {
      if (has(s, 'hit', 1, 'heavy')) return good(t('막기를 뚫었습니다.'));
      if (has(s, 'hit', 1)) return bad(t('막기가 다 떨어져서 맞았습니다. 이번에는 강공격으로 뚫으세요.'));
      if (has(s, 'block', 1)) return { say: t('기본공격은 막힙니다. 강공격을 누르세요.') };
      if (doing(before.players[0], 'heavy', 'active') && doing(s.players[0], 'heavy', 'recovery')) return { say: t('강공격은 짧습니다. 더 다가가서 누르세요.') };
      return null;
    },
  },
  {
    id: 'stop',
    name: t('강공격 끊기'),
    gap: 300,
    need: 3,
    say: t('강공격은 막을 수 없습니다. 상대가 붉게 빛나면 바로 기본공격을 누르세요.'),
    keys: ['attack'],
    brief: (m) => m.done === 2 && { say: t('이번에는 원래 속도입니다. 뒤로 대시해서 피해도 됩니다.'), keys: ['attack', 'left', 'dash'] },
    speed: (m) => (m.done < 2 ? 0.6 : [1, 0.8][m.fails] ?? 0.6),
    foe: (m, s) => (m.go === undefined ? wait(m, s, CLOSE, heavy) : 0),
    freeze: (m) => m.t - m.go === 6 && { press: attack, say: t('지금 기본공격을 누르세요.') },
    watch(m, s, before) {
      if (m.go !== undefined && m.edge & attack) m.tried = true;
      if (m.go !== undefined && m.edge & dash && !(m.buttons & left)) m.forward = true;
      if (has(s, 'hit', 0)) {
        if (m.forward) return bad(t('앞으로 대시했습니다. 왼쪽을 누른 채 대시하세요.'));
        if (m.tried) return bad(t('조금 늦었습니다. 붉은 빛이 보이면 바로 누르세요.'));
        return bad(s.guarding[0] || before.guarding[0] ? t('강공격은 막기를 뚫습니다. 막지 말고 기본공격을 누르세요.') : t('맞기 전에 기본공격을 누르세요. 상대가 붉게 빛날 때입니다.'));
      }
      if (m.go !== undefined && has(s, 'hit', 1)) return doing(before.players[1], 'heavy', 'startup') ? good(t('끊었습니다.')) : retry(t('이번에는 강공격이 나오기 전에 치세요.'));
      if (passed(m, s, before)) return m.done === 2 ? good(t('피했습니다.')) : retry(t('잘 피했습니다. 이번에는 기본공격으로 끊어 보세요.'));
      return tooSoon(m, s);
    },
  },
  {
    id: 'wake',
    name: t('일어날 때'),
    gap: 185,
    setup: 'downed',
    // 답을 알려 주는 상황 다음에는 같은 행동을 한 번 더 해서 스스로 고르게 한다
    deck: [{ foe: 'attack', answer: 'guard' }, { foe: 'attack' }, { foe: 'heavy', answer: 'attack' }, { foe: 'heavy' }, { foe: 'attack', answer: 'roll' }],
    say: t('또 기본공격이 옵니다. 직접 골라 보세요.'),
    keys: ['guard', 'attack', 'dash'],
    brief: ({ kind }) => WAKE[kind.answer] ?? (kind.foe === 'heavy' && { say: t('또 강공격이 옵니다. 직접 골라 보세요.') }),
    foe(m, s) {
      if (m.go !== undefined || !isFree(s, 1)) return 0;
      m.go = m.t;
      return near(s, 1000) | (m.kind.foe === 'heavy' ? heavy : attack);
    },
    // 스스로 고르는 상황도 세 번 이어서 실패하면 앞의 답을 다시 알려 준다
    freeze: (m, s) => s.down[0] === 6 && WAKE[m.kind.answer ?? (m.fails >= 3 && { attack: 'guard', heavy: 'attack' }[m.kind.foe])],
    watch(m, s) {
      const { kind } = m;
      const id = s.players[0].act?.id;
      if (id) m.used ??= id;
      if (s.down[0] > 8 && m.edge & (attack | dash)) m.early = true;
      if (m.edge & guard) m.held = true;
      if (has(s, 'hit', 0)) {
        if (m.early && !m.used) return bad(t('너무 일찍 눌렀습니다. 일어나는 순간에 누르세요.'));
        if (kind.foe === 'heavy' && m.used === 'attack') return bad(t('늦었습니다. 고리가 다 찰 때 누르세요.'));
        if (kind.foe === 'heavy') return bad(t('강공격은 막을 수 없습니다. 기본공격으로 끊거나, 대시로 굴러 피하세요.'));
        if (m.held && !(m.buttons & guard)) return bad(t('너무 빨리 뗐습니다. 일어날 때까지 누르고 계세요.'));
        return bad(m.used === 'attack' ? t('쓰러뜨린 쪽이 먼저 움직여서 집니다. 막거나, 대시로 굴러 피하세요.') : t('기본공격이 옵니다. 막거나, 대시로 굴러 피하세요.'));
      }
      const safe = m.go !== undefined && m.t - m.go > 44;
      const answer = has(s, 'block', 0) ? 'guard' : has(s, 'hit', 1) ? 'attack' : safe ? 'roll' : null;
      if (!answer) return null;
      if (answer === 'roll' && m.used !== 'roll') return retry(t('이번에는 맞지 않았습니다. 막기, 기본공격, 대시 중에서 골라 보세요.'));
      if (kind.answer && answer !== kind.answer) return retry(t('그것도 됩니다. 이번에는 알려 준 대로 해 보세요.'));
      return good({ guard: t('막았습니다.'), attack: t('끊었습니다.'), roll: t('피했습니다.') }[answer]);
    },
  },
  {
    id: 'leap',
    name: t('점프 공격'),
    gap: 260,
    need: 2,
    say: t('상대 쪽으로 뛰고, 땅에 닿기 조금 전에 기본공격을 누르세요.'),
    keys: ['right', 'jump', 'attack'],
    speed: slowly,
    foe: (m, s) => near(s, 420),
    // 처음 한 번만 알맞은 때에 멈춘다
    freeze: (m, s) => !m.done && !s.players[0].grounded && !s.players[0].act && s.players[0].vy < -200 && gap(s) < 215 && { press: attack, say: t('지금 기본공격을 누르세요.') },
    watch(m, s, before) {
      const [me, was] = [s.players[0], before.players[0]];
      if (!was.grounded && has(s, 'cast', 0, 'attack')) m.vy = me.vy;
      if (has(s, 'hit', 1)) return was.grounded ? bad(t('땅에서 쳤습니다. 먼저 뛰세요.')) : good();
      const landed = !was.grounded && me.grounded;
      if (landed && was.act?.id === 'attack') return bad(m.vy < -350 ? t('늦었습니다. 조금 더 일찍 누르세요.') : t('너무 일찍 눌렀습니다. 땅에 닿기 조금 전에 누르세요.'));
      if (landed) return { say: t('땅에 닿기 조금 전에 기본공격을 누르세요.') };
      return was.grounded && swings(was) && !me.act && bad(t('땅에서 쳤습니다. 먼저 뛰세요.'));
    },
  },
  {
    id: 'spar',
    name: t('연습 경기'),
    need: 1,
    spar: true,
    say: t('배운 것으로 한 라운드를 싸워 보세요.'),
    keys: [],
  },
];

/** 뛰어넘을 공격마다의 글 */
const HOP = {
  heavy: t('강공격은 뛰어넘을 수도 있습니다. 상대가 붉게 빛나면 앞으로 뛰어서 기본공격으로 치세요.'),
  attack: t('상대가 기본공격을 되풀이합니다. 칼을 휘두를 때 뛰어넘어 기본공격으로 치세요.'),
};

/** 일어날 때의 답. 멈출 때의 글과 키로도 쓴다 */
const WAKE = {
  guard: { press: guard, keys: ['guard'], say: t('쓰러졌습니다. 기본공격이 옵니다. 막기를 누르고 계세요.') },
  attack: { press: attack, keys: ['attack'], say: t('이번에는 강공격이 옵니다. 일어날 때 기본공격을 눌러 끊으세요.') },
  roll: { press: dash, keys: ['dash'], say: t('일어날 때 대시를 누르면 뒤로 굴러서 피합니다.') },
};


/** 더 배우기 */
export const MORE = [
  {
    id: 'confirm',
    name: t('막히면 멈추기'),
    gap: 230,
    deck: ['hit', 'hit', 'block', 'block'],
    shuffle: true,
    say: t('기본공격이 맞으면 한 번 더 누르고, 막히면 멈추세요.'),
    keys: ['attack'],
    speed: slowly,
    foe(m, s) {
      // 미리 보고 알 수 없게, 판정이 나오기 직전에 막는다
      const { act } = s.players[0];
      if (m.kind === 'block' && act?.id === 'attack' && act.left <= (m.fails >= 3 ? 9 : 5)) m.shield = 70;
      return m.shield-- > 0 ? guard : near(s, 300);
    },
    watch(m, s, before) {
      if (has(s, 'hit', 1, 'heavy')) return retry(t('이번에는 기본공격으로 하세요.'));
      if (has(s, 'hit', 1, 'follow')) return good(t('맞은 것을 보고 이어 쳤습니다.'));
      if (has(s, 'hit', 1) || has(s, 'block', 1)) m.at ??= m.t;
      if (has(s, 'block', 1)) m.blocked = true;
      if (m.blocked && has(s, 'cast', 0, 'follow')) return bad(t('막혔을 때 이어 치면 반격당합니다. 멈추세요.'));
      if (m.t - m.at > 36) return m.blocked ? good(t('막힌 것을 보고 멈췄습니다.')) : bad(t('맞았습니다. 이럴 때는 한 번 더 누르세요.'));
      return m.at === undefined && swings(before.players[0]) && !s.players[0].act && { say: FAR };
    },
  },
  {
    id: 'whiff',
    name: t('헛친 틈 치기'),
    gap: 330,
    need: 3,
    say: t('닿지 않는 거리에서 기다리다가, 상대가 헛치면 들어가서 기본공격을 누르세요.'),
    keys: ['left', 'right', 'attack'],
    speed: slowly,
    foe: (m, s) => (m.go === undefined ? wait(m, s, 278, attack) : 0),
    watch(m, s, before) {
      if (has(s, 'hit', 0)) return bad(t('너무 가까웠습니다. 칼이 닿지 않는 곳에서 기다리세요.'));
      if (has(s, 'block', 0)) return retry(t('이번에는 막지 말고, 물러나서 헛치게 하세요.'));
      if (m.go !== undefined && has(s, 'hit', 1)) return doing(before.players[1], 'attack', 'recovery') ? good(t('헛친 틈을 쳤습니다.')) : retry(t('상대가 헛친 다음에 치세요.'));
      if (m.go !== undefined && isFree(s, 1)) return bad(t('늦었습니다. 헛치는 것을 보면 바로 들어가서 치세요.'));
      return tooSoon(m, s);
    },
  },
  {
    id: 'duck',
    name: t('뛰어드는 상대'),
    gap: 330,
    need: 2,
    say: t('상대가 뛰어서 공격하면 아래를 누르고 계세요.'),
    keys: ['down'],
    speed: slowly,
    foe(m, s) {
      const { me, far, to } = sight(s, 1);
      if (m.go === undefined) return wait(m, s, 260, to | jump);
      if (me.grounded) return 0;
      // 더 일찍 누르면 서 있는 상대에게도 닿지 않는다
      if (me.vy > -230 || far > 235 || m.cut) return to;
      m.cut = true;
      return to | attack;
    },
    freeze: (m) => m.t - m.go === 14 && { press: down, say: t('지금 아래를 누르고 계세요.') },
    watch(m, s, before) {
      if (has(s, 'hit', 0)) return bad(t('뛰는 것이 보이면 바로 아래를 누르고 계세요.'));
      if (has(s, 'block', 0)) return retry(t('막아도 됩니다. 이번에는 아래를 눌러 피해 보세요.'));
      if (m.go !== undefined && has(s, 'hit', 1)) return retry(t('이번에는 치지 말고 아래를 누르세요.'));
      if (passed(m, s, before)) return s.players[0].crouching ? good(t('피했습니다.')) : retry(t('이번에는 자리에서 아래를 눌러 피해 보세요.'));
      if (m.t - m.go > 90) return retry(t('이번에는 자리에서 아래를 눌러 피해 보세요.'));
      return tooSoon(m, s);
    },
  },
  {
    id: 'hop',
    name: t('뛰어넘어 치기'),
    gap: 260,
    deck: ['heavy', 'heavy', 'attack'],
    keys: ['right', 'jump', 'attack'],
    brief: ({ kind }) => ({ say: HOP[kind] }),
    speed: (m) => (m.kind === 'heavy' ? (m.fails >= 3 ? 0.5 : 0.6) : slowly(m)),
    foe(m, s) {
      if (m.go === undefined) return wait(m, s, m.kind === 'heavy' ? CLOSE : 275, m.kind === 'heavy' ? heavy : attack);
      return m.kind === 'attack' && isFree(s, 1) ? near(s, 290) || ((m.t - m.go) % 80 ? 0 : attack) : 0;
    },
    freeze: (m) => m.kind === 'heavy' && m.t - m.go === 8 && { press: jump, keys: ['right', 'jump'], say: t('지금 오른쪽을 누른 채 점프하세요.') },
    watch(m, s, before) {
      const [me, was] = [s.players[0], before.players[0]];
      if (was.grounded && !me.grounded && !has(s, 'hit', 0)) m.leapt = m.t;
      if (m.go === undefined) return tooSoon(m, s);
      if (has(s, 'hit', 0)) {
        if (m.kind === 'attack') return bad(m.leapt ? t('내려올 때 맞았습니다. 상대가 칼을 휘두르면 바로 뛰세요.') : t('칼이 닿지 않는 곳에서 기다리다가, 상대가 칼을 휘두르면 뛰세요.'));
        return bad(m.leapt > m.go ? t('늦게 뛰었습니다. 붉은 빛이 보이면 바로 뛰세요.') : t('상대가 붉게 빛나면 오른쪽을 누른 채 점프하세요.'));
      }
      if (has(s, 'block', 0)) return retry(t('이번에는 막지 말고 뛰어넘으세요.'));
      if (has(s, 'hit', 1)) {
        if (was.grounded) return retry(t('그것도 됩니다. 이번에는 뛰어넘어서 치세요.'));
        return m.kind === 'attack' ? good(t('뛰어넘어 쳤습니다. 점프 공격이 막히면 반격당하니, 상대가 공격할 때 뛰세요.'), 180) : good(t('뛰어넘어 쳤습니다.'));
      }
      if (!was.grounded && me.grounded && m.leapt) return bad(t('잘 뛰어넘었습니다. 땅에 닿기 조금 전에 기본공격도 누르세요.'));
      return m.kind === 'heavy' && isFree(s, 1) && me.grounded ? retry(HOP.heavy) : null;
    },
  },
  {
    id: 'press',
    name: t('쓰러뜨린 뒤'),
    gap: 185,
    setup: 'downs',
    deck: ['guard', 'attack', 'roll'],
    shuffle: true,
    say: t('상대가 쓰러졌습니다. 일어나며 무엇을 하는지 보고 맞히세요. 맞힐 때까지 같은 행동을 합니다.'),
    keys: ['attack', 'heavy', 'guard', 'dash'],
    speed: slowly,
    foe(m, s) {
      if (s.down[1]) return 0;
      m.up = (m.up ?? 0) + 1;
      if (m.kind === 'guard') return m.up < 60 ? guard : 0;
      if (m.kind === 'attack') return m.up === 1 ? near(s, 1000) | attack : 0;
      return m.up < 4 ? dash : 0;
    },
    watch(m, s) {
      if (has(s, 'hit', 1)) return good(t('맞혔습니다.'));
      if (!has(s, 'hit', 0) && !has(s, 'block', 1) && !(m.up > 62)) return null;
      return bad({
        guard: t('상대는 막습니다. 강공격으로 뚫으세요.'),
        attack: t('상대는 일어나자마자 기본공격을 합니다. 일어나기 전에 치거나, 막고 반격하세요.'),
        roll: t('상대는 뒤로 구릅니다. 대시로 따라가서 치세요.'),
      }[m.kind]);
    },
  },
];

// ── 진행 ──

/** 단계 하나의 진행. 화면은 say, keys, tone, frozen, count, need, stuck, spar, speed를 읽는다. */
export class Lesson {
  /** @param teach 첫 시도에 멈춰서 가르칠지. 시험에서 끈다 */
  constructor(DuelSim, rules, lesson, seed = 1, teach = true) {
    Object.assign(this, { DuelSim, rules, lesson, seed, teach });
    this.skills = rules.class.skills.map((s) => s.id);
    this.rand = rng(seed);
    this.spar = Boolean(lesson.spar);
    this.deck = lesson.deck && [...lesson.deck];
    if (lesson.shuffle) this.deck.forEach((card, i) => this.swap(i, between(this.rand, i, this.deck.length - 1)));
    this.need = this.deck?.length ?? lesson.need;
    this.count = this.fails = this.since = 0;
    this.tone = this.why = '';
    this.open();
  }

  swap(i, j) {
    [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]];
  }

  get speed() {
    return this.frozen || this.end ? 1 : this.lesson.speed?.(this.m) ?? 1;
  }

  get stuck() {
    return !this.spar && (this.fails >= MANY || this.since > LONG);
  }

  get frozen() {
    return Boolean(this.stop);
  }

  free() {
    this.sim?.free();
    this.sim = null;
  }

  /** 지금 시도를 새로 연다. sim이 바뀐다. */
  restart() {
    if (this.count >= this.need) this.count = 0;
    this.why = '';
    this.open();
  }

  /** 시도 하나의 장면을 만든다. */
  open() {
    const { lesson, rand, count, fails } = this;
    this.free();
    this.sim = new this.DuelSim(0);
    const m = { t: 0, rand, kind: this.deck?.[count], done: count, fails, fresh: !this.why && !fails && !count };
    Object.assign(this, { m, end: null, stop: null, left: 0, hold: 0, tone: '', sent: 0, stale: PRESSED });
    // 처음 해 보는 상황이거나 세 번 이어서 실패하면 멈춰서 가르친다
    this.teaches = this.teach && fails % 3 === 0 && Boolean(fails || !count || this.deck);
    const { say, keys } = lesson.brief?.(m) || lesson;
    this.say = this.why || say;
    this.keys = keys ?? lesson.keys;
    if (this.spar) {
      this.foe = new Spar(this.rules, 1, this.seed + this.since);
      this.snap = this.read();
      return;
    }
    this.place(lesson.gap);
    if (lesson.setup) {
      this.sim.tick_local(...(lesson.setup === 'downed' ? [0, heavy] : [heavy, 0]));
      for (let i = 0; i < 60 && !this.snap.now.some((e) => e.kind === 'hit'); i++) this.run(0, 0);
      this.hold = this.why ? READ : READ_NEW;
    }
  }

  /** 준비 시간을 넘기고, 둘을 앞으로만 걷게 해 가운데에서 `gap`만큼 떨어져 마주 보게 한다. */
  place(gap) {
    for (let i = 0; i < this.rules.ready_frames; i++) this.sim.tick_local(0, 0);
    const { ground_friction: drag } = this.rules.class.physics;
    const middle = this.rules.arena_width / 2;
    this.snap = this.read();
    for (let i = 0; i < 300; i++) {
      const [a, b] = this.snap.players;
      const walk = (p, rest, key) => (rest > (p.vx * p.vx) / (2 * drag) + 2 ? key : 0);
      const keys = [walk(a, middle - gap / 2 - a.x, right), walk(b, b.x - middle - gap / 2, left)];
      if (!keys[0] && !keys[1] && !a.vx && !b.vx) return;
      this.run(...keys);
    }
  }

  /** 이번 틱의 사건(now)과 스킬의 이름을 더한 상태 */
  read() {
    const s = JSON.parse(this.sim.snapshot());
    s.now = s.events.filter(([frame]) => frame === s.frame).map(([, e]) => ({ ...e, skill: this.skills[e.skill] }));
    for (const { act } of s.players) if (act) act.id = this.skills[act.skill];
    return s;
  }

  run(mine, foe) {
    this.sim.tick_local(mine, foe);
    this.snap = this.read();
  }

  /** 60분의 1초마다 부른다(speed가 1보다 작으면 그만큼 드물게). 'scene'이면 sim이 바뀌었고 'done'이면 끝났다. */
  tick(buttons) {
    if (!this.stop) this.since++; // 글을 읽는 동안은 세지 않는다
    // 장면이 바뀌기 전부터 누르고 있던 공격은 떼었다 누를 때까지 모른 척한다
    this.stale &= buttons;
    if (this.hold > 0) {
      this.hold--;
      return null;
    }
    if (this.spar) return this.fight(buttons & ~this.stale);
    if (this.teaches && !this.stop && !this.end) this.freeze(buttons);
    const mine = buttons & ~this.stale;
    if (this.stop) {
      const { press, not = 0 } = this.stop;
      if (!(mine & press) || mine & not) return null;
      this.stop = null;
      this.teaches = false;
      // 멈추기 전에 누르고 있던 버튼이면, 떼었다 다시 누른 것을 규칙에도 알린다
      if (this.sent & press & PRESSED) this.step(mine & ~press);
    }
    this.step(mine);
    if (!this.end) return this.snap.left < LATE ? this.reopen() : null;
    if (--this.left > 0) return null;
    return this.count >= this.need ? 'done' : this.reopen();
  }

  reopen() {
    this.open();
    return 'scene';
  }

  freeze(buttons) {
    const stop = this.lesson.freeze?.(this.m, this.snap);
    if (!stop) return;
    this.stop = stop;
    this.say = stop.say;
    this.keys = stop.keys ?? Object.keys(BUTTON).filter((id) => BUTTON[id] === stop.press);
    this.tone = '';
    this.stale = PRESSED & buttons & this.sent;
  }

  step(mine) {
    const { m, lesson, snap: before } = this;
    const foe = this.end ? 0 : lesson.foe(m, before);
    Object.assign(m, { buttons: mine, edge: mine & ~this.sent });
    this.run(mine, foe);
    this.sent = mine;
    m.t++;
    if (this.end) return;
    const seen = lesson.watch(m, this.snap, before);
    if (seen?.end) this.finish(seen);
    else if (m.mash > 150) this.say = MASHING;
    else if (seen?.say) this.say = seen.say;
  }

  finish({ end, say, rest }) {
    Object.assign(this, { end, say, tone: end === 'retry' ? '' : end, left: rest });
    this.why = end === 'good' ? '' : say;
    if (end === 'bad') this.fails++;
    if (end !== 'good') return;
    this.count++;
    this.fails = this.since = 0;
  }

  /** 쉬운 상대와 한 라운드. 이기든 지든 끝난다. */
  fight(mine) {
    this.run(mine, this.foe.buttons(this.snap));
    const round = this.snap.now.find((e) => e.kind === 'round');
    if (round) {
      this.end = 'good';
      this.count = 1;
      this.left = this.rules.rest_frames - 20; // 다음 라운드가 시작되기 전에 끝낸다
      this.tone = round.winner === 0 ? 'good' : '';
      this.say = [t('이겼습니다.'), t('졌습니다.'), t('비겼습니다.')][round.winner];
    }
    else if (!this.end && this.snap.phase === 'fight' && this.snap.left < this.rules.round_frames - 120) this.say = '';
    return this.end && --this.left <= 0 ? 'done' : null;
  }
}
