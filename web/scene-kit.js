// 두 도감(보스, 직업)이 함께 쓰는 장면 도구: 조용한 보스 만들기와, 정해 둔 동작을 입력으로 바꾸기.

export const NEVER = 36000;

/** 전투에서 필요 없는 것을 모두 끈 보스. */
export function quiet(boss, bossX, playerX) {
  const b = structuredClone(boss);
  Object.assign(b, { spawn_x: bossX, player_spawn_x: playerX, mist: null, idle_frames: [NEVER, NEVER], walk_speed: 0 });
  b.gimmick.threads.volley_cooldown = NEVER;
  return b;
}

/** 보스가 이 패턴만 쓴다. */
export function onlyBoss(boss, id, bossX, playerX) {
  const b = quiet(boss, bossX, playerX);
  b.idle_frames = [90, 90];
  for (const p of b.patterns) {
    if (p.id === id) Object.assign(p, { weight: 1, min_phase: 0, max_phase: null });
    else p.weight = 0;
  }
  return b;
}

export const bossStarts = (id) => (snap, boss) => boss.patterns[snap.boss.actor.pattern].id === id && snap.boss.actor.phase === 'telegraph';

/** 장면이 시작되기 전에 보여 줄 시간 */
export const LEAD = 40;

const ACTIONS = { jump: 3, up_jump: 4, attack: 5, dash: 6, guard: 7, interact: 9 };

/**
 * 정해 둔 동작을 한 프레임씩 입력으로 바꾼다. 상태를 보고 목적지까지 걷는 것 말고는 판단하지 않는다.
 * 동작(steps)은 장면이 시작된 때(0)부터 센 프레임에 맞춰 한다. 시작하기 전이면 at이 음수다.
 *   go: 보스 앞쪽을 +로 하는 거리만큼 떨어진 곳으로 걷기, walk: 맵의 x로 걷기, away: 소환수에게서 떨어지기,
 *   move: 이 방향(-1, 1)을 frames 동안 누르기, crouch: 이 프레임 수만큼 엎드리기,
 *   press: 공용 동작을 한 번 누르기, skill: 스킬 id를 한 번 누르기 (every를 주면 until까지 되풀이),
 *   hold, float: 누른 스킬의 키를 이 프레임 수만큼 떼지 않기
 */
export class Player {
  /** @param skills 직업 JSON의 스킬 목록. skill을 쓰는 동작이 있을 때만 필요하다 */
  constructor(steps, skills = []) {
    this.steps = steps.map((s) => (s.skill ? { ...s, index: indexOf(skills, s.skill) } : s));
    this.target = null;
    this.done = new Set();
  }

  /** sim.tick에 넘길 [이동, 엎드리기, 누름, 스킬, 누르고 있는 스킬, 체공] */
  input(t, snap) {
    const { x } = snap.player;
    let [way, crouch, trigger, skill, hold, float] = [0, false, -1, -1, -1, false];
    this.steps.forEach((s, i) => {
      const since = t - s.at;
      if (since < 0) return;
      const now = s.every ? since % s.every === 0 && t <= (s.until ?? Infinity) : since === 0;
      if (s.crouch) crouch ||= since < s.crouch;
      else if (s.move) way = since < s.frames ? s.move : way;
      else if (s.press) {
        if (now) trigger = ACTIONS[s.press];
      } else if (s.skill) {
        if (now) skill = s.index;
        if (since < (s.hold ?? 0)) hold = s.index;
        float ||= since < (s.float ?? 0);
      } else if (s.to === 'altar') {
        if (snap.gimmick.altar) this.target = snap.gimmick.altar.x;
      } else if (!this.done.has(i)) {
        this.done.add(i);
        this.target = this.#place(s, snap);
      }
    });
    const gap = this.target === null ? 0 : this.target - x;
    return [way || (Math.abs(gap) < 12 ? 0 : Math.sign(gap)), crouch, trigger, skill, hold, float];
  }

  #place(s, { player, boss, minions }) {
    if ('walk' in s) return s.walk;
    if ('go' in s) return boss.actor.x + boss.actor.facing * s.go;
    const from = minions.find(Boolean).actor.x;
    return from + (player.x >= from ? 1 : -1) * s.away;
  }
}

function indexOf(skills, id) {
  const i = skills.findIndex((s) => s.id === id);
  if (i < 0) throw new Error(`없는 스킬: ${id}`);
  return i;
}

/** 장면을 처음부터 돌려 시작하는 프레임을 찾는다. entry.start가 있으면 그대로 쓴다. */
export function findStart(Sim, entry, bossJson, job = 'basic') {
  const boss = entry.scene(bossJson);
  if (entry.start) return { boss, start: entry.start };
  const sim = Sim.with_boss(entry.seed ?? 1, job, JSON.stringify(boss));
  for (let f = 1; f < 4000; f++) {
    sim.tick(0, false, -1, -1, -1, false);
    if (entry.starts(JSON.parse(sim.snapshot()), boss)) {
      sim.free();
      return { boss, start: f };
    }
  }
  sim.free();
  throw new Error(`${entry.id}: 패턴이 시작되지 않음`);
}
