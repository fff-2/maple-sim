// 튜토리얼: 조용한 보스를 상대로 하나씩 해 본다. 상황은 보스 JSON을 고쳐 만들고, 해냈는지는 시뮬레이터가 돌려준 상태와 이벤트로만 본다.
// 화면은 모른다 (main.js가 보여 준다). tests/tutorial.mjs가 단계마다 통과할 수 있는지 확인한다.
import { NEVER, onlyBoss, quiet } from '../guide/scene-kit.js';
import { t } from '../i18n/lang.js';

/** 해낸 뒤 다음으로 넘어가기까지, 실패한 뒤 다시 시작하기까지의 틱 */
const PRAISE = 80;
const AGAIN = 90;

/** 영혼베기가 오지 않고, 실에 맞아도 조각이 떨어지지 않는 연습용 보스 */
function calm(boss) {
  const b = structuredClone(boss);
  b.gimmick.threads.fragments.count = 0;
  b.gimmick.scythe = [{ hp_above: 0, frames: NEVER }];
  return b;
}

/** 이 공격만 쉬지 않고 쓴다 */
function repeats(boss, id, bossX, playerX) {
  const b = onlyBoss(calm(boss), id, bossX, playerX);
  for (const p of b.patterns) p.cooldown = 0;
  return b;
}

/** 실만 내린다. 시작하는 자리(700)는 순서표 어느 것이 나와도 실에 맞는 곳이다 */
function onlyThreads(boss, every) {
  const b = quiet(calm(boss), 1500, 700);
  Object.assign(b.gimmick.threads, { volley_cooldown: every, volley_chance: 1 });
  return b;
}

const has = (events, type) => events.some((e) => e.type === type);
/** 보스가 바라보는 쪽으로 얼마나 앞에 있는지. 음수면 등 뒤다 */
const ahead = ({ player, boss: { actor } }) => (player.x - actor.x) * actor.facing;
/** 쉬는 보스의 공격이 닿지 않는 곳에 있는지 */
const tooFar = (snap, reach) => snap.boss.actor.phase === 'idle' && Math.abs(ahead(snap)) > reach;

/**
 * 단계. scene은 보스 JSON을 고치고, watch는 틱마다 불린다.
 *   watch(기억, 지금 상태, 이벤트) → { say, keys: 바꿀 글과 키, usual: 원래 글로, end: 'pass' | 'again' }
 */
export const STEPS = [
  {
    id: 'attack',
    scene: (boss) => quiet(calm(boss), 1050, 700),
    say: t('보스에게 다가가서 공격하세요.'),
    keys: ['left', 'right', 'attack'],
    watch(m, { boss }) {
      if (boss.hp < (m.hp ?? boss.hp)) m.hits = (m.hits ?? 0) + 1;
      m.hp = boss.hp;
      return m.hits >= 3 && { end: 'pass' };
    },
  },
  {
    id: 'jump',
    scene: (boss) => quiet(calm(boss), 1300, 700),
    say: t('뛰어오른 다음 공중에서 점프를 한 번 더 누르세요.'),
    keys: ['jump'],
    watch: (m, { player }) => player.air_jump_used && { end: 'pass' },
  },
  {
    id: 'up_jump',
    scene: (boss) => quiet(calm(boss), 1300, 700),
    say: t('이번에는 윗점프입니다. 뛰어오른 다음 위를 누른 채 점프를 한 번 더 누르세요.'),
    keys: ['up', 'jump'],
    watch: (m, { player }) => player.up_jump_used && { end: 'pass' },
  },
  {
    id: 'behind',
    scene: (boss) => repeats(boss, 'forward_slash', 900, 760),
    say: t('보스가 낫을 뒤로 빼면 대시로 등 뒤에 가세요.'),
    keys: ['dash'],
    watch(m, snap, events) {
      const { phase } = snap.boss.actor;
      const was = m.phase;
      m.phase = phase;
      if (has(events, 'player_hit')) return { end: 'again', say: t('앞에 있으면 맞습니다. 낫을 뒤로 뺄 때 대시로 등 뒤에 가세요.') };
      if (phase === 'telegraph' && was !== phase) m.blocked = false;
      if (has(events, 'hit_blocked')) m.blocked = true;
      // 쉬기 시작하면 보스가 바로 돌아보므로 판정이 끝나는 틱에 본다
      if (was === 'active' && phase === 'recovery' && !m.blocked && ahead(snap) < 0) return { end: 'pass' };
      return tooFar(snap, 420) ? { say: t('너무 멉니다. 보스 앞으로 다가가세요.'), keys: ['left', 'right'] } : { usual: true };
    },
  },
  {
    id: 'guard',
    scene: (boss) => repeats(boss, 'bind_volley', 900, 760),
    say: t('이번에는 피하지 말고, 보스가 낫을 세우면 무적을 쓰세요.'),
    keys: ['guard'],
    done: t('막았습니다. 붉은 실도 무적으로 막을 수 있습니다.'),
    watch(m, snap, events) {
      if (has(events, 'hit_blocked')) return { end: 'pass' };
      if (has(events, 'player_hit')) return { end: 'again', say: t('맞으면 묶여서 무적을 쓸 수 없습니다. 조금 더 일찍 누르세요.') };
      return tooFar(snap, 600) ? { say: t('너무 멉니다. 보스 앞으로 다가가세요.'), keys: ['left', 'right'] } : { usual: true };
    },
  },
  {
    id: 'threads',
    scene: (boss) => onlyThreads(boss, 192),
    say: t('초록 선은 곧 붉은 실이 됩니다. 선이 없는 곳으로 가세요.'),
    keys: ['left', 'right'],
    watch(m, { gimmick: g }, events) {
      const hanging = g.threads.some(Boolean);
      const ended = m.hanging && !hanging;
      m.hanging = hanging;
      if (has(events, 'skull_reddened')) {
        Object.assign(m, { dirty: true, clean: 0 });
        return { say: t('실에 맞아 해골이 빨개졌습니다. 선이 없는 곳으로 가세요.') };
      }
      if (has(events, 'hit_blocked')) {
        m.dirty = true;
        return { say: t('이번에는 무적 없이 움직여서 피하세요.') };
      }
      if (!ended) return null;
      if (!m.dirty) m.clean = (m.clean ?? 0) + 1;
      const good = !m.dirty;
      m.dirty = false;
      if (m.clean >= 2) return { end: 'pass' };
      return good && { say: t('잘 피했습니다. 한 번 더 피해 보세요.') };
    },
  },
  {
    id: 'altar',
    scene(boss) {
      const b = onlyThreads(boss, 240);
      b.gimmick.scythe = structuredClone(boss.gimmick.scythe);
      b.gimmick.candle_fraction = 0.1; // 한 번만 맞아도 제단이 나온다
      b.gimmick.altar.spawn_delay = 150; // 빨간 해골의 설명을 읽을 시간
      b.gimmick.altar.margin = 800; // 제단이 가운데쯤에 나온다
      return b;
    },
    say: t('이번에는 일부러 맞아 보세요. 초록 선 위에 서 있으면 됩니다.'),
    keys: [],
    done: t('빨간 해골이 초록으로 돌아왔습니다. HP도 모두 찹니다.'),
    hold: 200,
    watch(m, { gimmick: g }, events) {
      if (has(events, 'altar_cleared')) return { end: 'pass' };
      if (g.altar) return { say: t('제단이 나왔습니다. 그 위에 서서 ‘제단’을 누르고 계세요.'), keys: ['left', 'right', 'interact'] };
      if (has(events, 'scythe_cut')) return { say: t('영혼베기에 빨간 해골이 사라졌습니다. 다시 맞아 보세요.'), keys: [] };
      return has(events, 'skull_reddened') && { say: t('빨간 해골은 영혼베기 때 사라집니다. 그 전에 제단을 풀어야 합니다.') };
    },
  },
];

/** 마지막 화면의 글 */
export const ENDING = [
  t('초록 해골이 모두 없어지면 집니다.'),
  t('실제 전투에서는 실에 세 번 맞아야 제단이 나옵니다.'),
  t('실에 맞으면 잠시 뒤 위에서 조각이 떨어집니다. 옆으로 피하세요.'),
  t('옆으로 날아오는 해골은 엎드려서 피합니다.'),
];

/** 한 단계의 진행. 다시 할 때는 새로 만들지 않고 `restart`를 부른다. */
export class Lesson {
  constructor(index) {
    this.index = index;
    this.step = STEPS[index];
    this.restart();
  }

  /** @param say 다시 하는 까닭. 없으면 처음 글이다 */
  restart(say = this.step.say) {
    this.memory = {};
    this.say = this.base = say;
    this.keys = this.step.keys;
    this.end = null;
    this.left = 0;
  }

  /** 틱마다 부른다. 'next'면 다음 단계로, 'again'이면 이 단계를 처음부터 연다. */
  tick(snap, events) {
    if (this.end) {
      this.left--;
      if (this.left > 0 && snap.outcome === 'running') return null;
      return this.end === 'pass' ? 'next' : 'again';
    }
    if (snap.outcome !== 'running') return 'again';
    const seen = this.step.watch(this.memory, snap, events) || {};
    if (seen.end) {
      this.end = seen.end;
      this.left = seen.end === 'pass' ? this.step.hold ?? PRAISE : AGAIN;
      this.say = seen.say ?? this.step.done ?? t('좋습니다.');
      if (seen.end === 'again') this.base = this.say;
    } else if (seen.say) {
      this.say = seen.say;
      this.keys = seen.keys ?? this.step.keys;
    } else if (seen.usual) {
      this.say = this.base;
      this.keys = this.step.keys;
    }
    return null;
  }
}
