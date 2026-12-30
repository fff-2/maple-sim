// 패턴 도감의 내용: 설명과, 시뮬레이터에서 그 패턴만 되풀이하게 하는 장면.
// `hit`은 맞았을 때의 장면에 띄우는 말이다. 수치는 여기 적지 않고 보스 JSON에서 읽는다. 피하는 동작과 맞는 동작이 정말 그렇게 되는지는 tests/patterns.mjs가 확인한다.

const NEVER = 36000;

/** 전투에서 필요 없는 것을 모두 끈 보스. */
function quiet(boss, bossX, playerX) {
  const b = structuredClone(boss);
  Object.assign(b, { spawn_x: bossX, player_spawn_x: playerX, mist: null, idle_frames: [NEVER, NEVER], walk_speed: 0 });
  b.gimmick.threads.volley_cooldown = NEVER;
  return b;
}

/** 실 다발을 이 간격마다, 늘 순서표의 첫 번째 모양으로 내린다. */
const fixedThreads = (b, every) => Object.assign(b.gimmick.threads, {
  volley_cooldown: every, volley_chance: 1, volleys: b.gimmick.threads.volleys.slice(0, 1),
});

/** 보스가 이 패턴만 쓴다. */
function onlyBoss(boss, id, bossX, playerX) {
  const b = quiet(boss, bossX, playerX);
  b.idle_frames = [90, 90];
  for (const p of b.patterns) {
    if (p.id === id) Object.assign(p, { weight: 1, min_phase: 0, max_phase: null });
    else p.weight = 0;
  }
  return b;
}

/** 소환수 하나가 이 패턴만 쓴다. 보기 쉽게 한 마리만 부른다. */
function onlyMinion(boss, summon, id, bossX, playerX) {
  const b = onlyBoss(boss, summon, bossX, playerX);
  b.patterns.find((p) => p.id === summon).follow_up = null;
  const m = b.minions.find((x) => x.patterns.some((p) => p.id === id));
  m.idle_frames = [90, 90];
  for (const p of m.patterns) if (p.id !== id) Object.assign(p, { weight: 0 });
  return b;
}

const bossStarts = (id) => (snap, boss) => boss.patterns[snap.boss.actor.pattern].id === id && snap.boss.actor.phase === 'telegraph';
const minionStarts = (id) => (snap, boss) => snap.minions.some(
  (m) => m && m.actor.phase === 'telegraph' && boss.minions[m.kind].patterns[m.actor.pattern].id === id,
);
const threadsStart = (snap) => snap.gimmick.threads.some(Boolean);

/** 예고 → 공격 → 빈틈을 시간 막대의 칸으로 바꾼다. `say`는 그동안 화면에 띄울 짧은 안내이고, 없으면 띄우지 않는다. */
const phases = (p, say, names = ['예고', '공격', '빈틈']) => ['telegraph', 'active', 'recovery']
  .slice(0, names.length)
  .map((kind, i) => ({ kind, name: names[i], frames: p[kind], say: say[i] }));
const bossStages = (id, ...say) => (boss) => phases(boss.patterns.find((p) => p.id === id), say);
const minionStages = (id, ...say) => (boss) => phases(boss.minions.flatMap((m) => m.patterns).find((p) => p.id === id), say);

/** 고정한 다발에서 x = 900에 서 있으면 실에 맞는 프레임 */
export const FIRST_HIT = 125;

const sec = (frames) => `${+(frames / 60).toFixed(1)}초`;
const pct = (v) => `${+(v * 100).toFixed(1)}%`;

/** 패턴 정의에서 읽은 수치 [이름, 값] */
function patternFacts(p) {
  const hit = [p.damage, ...(p.shots?.length ? [p.shots[0].damage] : [])].filter(Boolean);
  return [
    ['피해', hit.length > 1 ? `낫 ${pct(hit[0])}, 해골 ${pct(hit[1])}` : hit.length ? `HP ${pct(hit[0])}` : '없음'],
    ['피할 시간', sec(p.telegraph)],
    ...(p.stun ? [[p.stun >= 120 ? '묶이는 시간' : '굳는 시간', sec(p.stun)]] : []),
    ...(p.cooldown ? [['다시 쓰기까지', `${sec(p.cooldown)} 이상`]] : []),
  ];
}

/** 이 항목이 나오는 페이즈 [처음, 끝] */
export function phasesOf(entry, boss) {
  const last = boss.phase_thresholds.length;
  const own = boss.patterns.find((p) => p.id === entry.source);
  if (own) return [own.min_phase, own.max_phase ?? last];
  const kind = boss.minions.find((m) => m.patterns.some((p) => p.id === entry.source));
  return kind ? [boss.patterns.find((p) => p.summon === kind.id).min_phase, last] : [0, last];
}

/** 화면에 보여 줄 이름과 수치 */
export function describe(entry, boss) {
  const p = [...boss.patterns, ...boss.minions.flatMap((m) => m.patterns)].find((x) => x.id === entry.source);
  return { name: entry.name ?? p.name, facts: entry.facts ? entry.facts(boss, p) : patternFacts(p) };
}

export const GROUPS = [
  { id: 'attack', name: '보스 공격', hint: '진 힐라의 기본 공격' },
  { id: 'gimmick', name: '실과 해골', hint: '해골을 지키는 데 필요한 패턴' },
  { id: 'minion', name: '소환수', hint: '보스가 불러내는 적' },
];

/**
 * 동작(steps)은 패턴이 시작된 때(0)부터 센 프레임에 맞춰 한다.
 *   go: 보스 앞쪽을 +로 하는 거리만큼 떨어진 곳으로 걷기, walk: 맵의 x로 걷기,
 *   press: 한 번 누르기(every를 주면 되풀이), crouch: 이 프레임 수만큼 엎드리기
 */
export const PATTERNS = [
  {
    id: 'forward_slash', group: 'attack', source: 'forward_slash',
    summary: '낫을 뒤로 뺐다가 앞쪽을 길게 베는 공격입니다.',
    detail: '앞쪽 범위가 넓지만 뒤쪽에는 닿지 않습니다. 데미지는 작은 편이고, 맞으면 뒤로 밀려납니다.',
    dodge: ['보스가 낫을 뒤로 빼면 보스를 지나 등 뒤로 이동합니다.', '거리가 있으면 대시를 같이 씁니다.'],
    tip: '뒤로 물러나는 것보다 등 뒤로 가는 쪽이 가깝고, 공격도 이어 갈 수 있습니다.',
    hit: '등 뒤로 가지 않았을 때',
    stages: bossStages('forward_slash', '등 뒤로 이동'),
    scene: (b) => onlyBoss(b, 'forward_slash', 760, 900), starts: bossStarts('forward_slash'),
    plays: { dodge: [{ at: 14, go: -90 }], hit: [] },
  },
  {
    id: 'downward_slash', group: 'attack', source: 'downward_slash',
    summary: '낫을 머리 위로 들었다가 내려찍는 공격입니다.',
    detail: '범위가 높아서 일반 점프로는 넘기 어렵고, 보스 바로 뒤까지 닿습니다. 예고도 짧은 편입니다.',
    dodge: ['낫을 머리 위로 들면 바로 대시해서 등 뒤로 넘어갑니다. 걸어서는 늦습니다.', '보스 바로 뒤도 맞으니 조금 더 떨어집니다.'],
    tip: '전방 베기를 피할 때보다 더 뒤로 가야 합니다.',
    hit: '등 뒤로 가지 않았을 때',
    stages: bossStages('downward_slash', '등 뒤로 대시'),
    scene: (b) => onlyBoss(b, 'downward_slash', 760, 830), starts: bossStarts('downward_slash'),
    plays: { dodge: [{ at: 4, go: -170 }, { at: 8, press: 'dash' }], hit: [] },
  },
  {
    id: 'bind', group: 'attack', source: 'bind_volley', name: '속박과 낫 휘두르기',
    summary: '앞쪽에 속박을 건 다음 낫을 크게 휘두르는 연속 공격입니다.',
    detail: '속박에 맞으면 움직일 수 없어서 이어지는 낫까지 맞고 멀리 밀려납니다. 묶여 있는 동안 붉은 실이나 독 안개가 겹치면 피해가 더 커집니다.',
    dodge: ['보스가 낫을 세우면 대시로 등 뒤에 갑니다. 걸어서는 늦기 쉽습니다.', '거리가 멀면 속박이 나오기 직전에 점프하고, 공중에서 윗점프(기본 ↑+Space)로 넘습니다.', '낫 휘두르기가 끝날 때까지 등 뒤에서 기다립니다.'],
    tip: '늦었다면 무적기를 쓰세요. 묶인 다음에는 쓸 수 없습니다.',
    facts: (b, p) => [
      ['피해', `HP ${pct(p.damage)} + ${pct(b.patterns.find((x) => x.id === 'bind_swing').damage)}`],
      ['피할 시간', sec(p.telegraph)], ['묶이는 시간', sec(p.stun)], ['다시 쓰기까지', `${sec(p.cooldown)} 이상`],
    ],
    hit: '속박에 맞았을 때',
    stages: (b) => {
      const [first, second] = ['bind_volley', 'bind_swing'].map((id) => b.patterns.find((p) => p.id === id));
      return [
        ...phases(first, ['등 뒤로 대시'], ['예고', '속박']),
        ...phases(second, ['낫 휘두르기까지 대기'], ['낫 예고', '낫', '빈틈']),
      ];
    },
    scene: (b) => onlyBoss(b, 'bind_volley', 660, 790), starts: bossStarts('bind_volley'),
    plays: { dodge: [{ at: 12, go: -90 }, { at: 16, press: 'dash' }], hit: [] },
  },
  {
    id: 'green_wave', group: 'attack', source: 'green_wave',
    summary: '보스 앞자리를 뺀 양옆으로 초록색 뼈가 솟는 공격입니다. 멀수록 높습니다.',
    detail: '보스 바로 앞에만 뼈가 솟지 않는 자리가 있고, 뒤쪽은 붙어 있어도 맞습니다. 멀리 도망가면 뼈가 높아서 넘을 수 없습니다. 한 번에 HP가 절반 깎입니다.',
    dodge: ['초록색 범위가 보이면 보스 바로 앞으로 붙습니다.', '뼈가 사라질 때까지 그 자리에서 공격합니다.'],
    tip: '초록색은 보스 앞, 보라색은 보스 뒤가 안전합니다.',
    hit: '보스와 떨어져 있었을 때',
    stages: bossStages('green_wave', '보스 앞으로 이동'),
    scene: (b) => onlyBoss(b, 'green_wave', 800, 1150), starts: bossStarts('green_wave'),
    plays: { dodge: [{ at: 20, go: 100 }], hit: [] },
  },
  {
    id: 'purple_wave', group: 'attack', source: 'purple_wave',
    summary: '보스 양옆으로 보라색 뼈가 솟는 공격입니다. 가까울수록 높습니다.',
    detail: '초록 뼈 파동과 반대로 보스 앞쪽이 가장 높습니다. 보스 바로 뒤에만 뼈가 솟지 않는 자리가 있습니다.',
    dodge: ['보라색 범위가 보이면 보스를 지나 등 뒤로 갑니다.', '보스 바로 뒤에 붙어 있습니다. 너무 멀어지면 뒤쪽 뼈에 맞습니다.'],
    tip: '안전한 자리가 좁아서 보스와 조금 겹치게 서는 것이 좋습니다.',
    hit: '보스 앞에 있었을 때',
    stages: bossStages('purple_wave', '보스 바로 뒤로 이동'),
    scene: (b) => onlyBoss(b, 'purple_wave', 800, 940), starts: bossStarts('purple_wave'),
    plays: { dodge: [{ at: 20, go: -140 }], hit: [] },
  },
  {
    id: 'spinning_slash', group: 'attack', source: 'spinning_slash',
    summary: '낫을 돌려 양옆을 벤 다음, 양쪽으로 해골을 날리는 공격입니다.',
    detail: '해골은 머리 높이로 날아오고, 낫보다 데미지가 큽니다.',
    dodge: ['낫이 닿지 않는 거리까지 물러납니다. 가까이 있었다면 대시를 씁니다.', '해골이 날아오면 엎드렸다가 지나간 뒤 일어납니다.', '물러나지 않고 피하려면 낫이 돌기 직전에 점프하고, 공중에서 윗점프(기본 ↑+Space)로 낫과 해골을 함께 넘습니다.'],
    tip: '낫은 맞더라도 해골은 피하는 것이 좋습니다.',
    hit: '가까이 서 있었을 때',
    stages: (b) => {
      const [telegraph, active] = bossStages('spinning_slash', '멀리 떨어지기')(b);
      return [telegraph, active, { kind: 'active', name: '해골', frames: 110, say: '엎드리기' }];
    },
    scene: (b) => onlyBoss(b, 'spinning_slash', 640, 860), starts: bossStarts('spinning_slash'),
    plays: { dodge: [{ at: 8, go: 470 }, { at: 130, crouch: 75 }], hit: [] },
  },
  {
    id: 'teleport', how: '대처법', group: 'attack', source: 'teleport',
    summary: '플레이어가 있는 자리로 순간이동합니다.',
    detail: '데미지는 없지만 이동한 뒤 바로 다음 공격을 할 수 있습니다. 공격이 닿지 않는 거리에 있을 때 자주 씁니다.',
    dodge: ['보스는 다음 공격을 시작하기 전까지 플레이어 쪽을 봅니다. 미리 뒤로 가도 소용이 없습니다.', '다음 공격의 예고를 보고 앞에 있을지 뒤로 갈지 정합니다.'],
    tip: '보스가 제단에 닿으면 제단이 사라집니다. 제단 위에 있을 때 순간이동 예고가 보이면 제단에서 떨어지세요.',
    facts: (b, p) => [['피해', '없음'], ['예고', sec(p.telegraph)], ['다시 쓰기까지', `${sec(p.cooldown)} 이상`]],
    stages: (b) => {
      const p = b.patterns.find((x) => x.id === 'teleport');
      return [
        { kind: 'telegraph', name: '예고', frames: p.telegraph, say: '순간이동 예고' },
        { kind: 'telegraph', name: '나타남', frames: p.active + p.recovery, say: '다음 공격 확인' },
      ];
    },
    scene: (b) => onlyBoss(b, 'teleport', 420, 1050), starts: bossStarts('teleport'),
    plays: { watch: [] },
  },

  {
    id: 'threads', group: 'gimmick', name: '붉은 실',
    summary: '천장에서 내려오는 실에 맞으면 초록 해골 하나가 빨간 해골로 바뀝니다.',
    detail: '초록색 선이 먼저 표시되고, 1초쯤 뒤 붉게 변할 때 닿으면 맞습니다. HP는 깎이지 않지만 잠시 묶이고, 촛불이 하나 켜집니다. 초록 해골이 모두 없어지면 바로 패배합니다. HP가 0이 됐을 때도 초록 해골 하나를 잃고 부활합니다.',
    dodge: ['초록색 선 사이의 빈 곳으로 이동합니다.', '실이 모두 사라질 때까지 움직이지 않습니다.'],
    tip: '실이 비스듬하면 바닥 위치가 아니라 캐릭터 높이에서 닿는지를 봐야 합니다. 피할 곳이 없으면 무적기를 씁니다.',
    facts: ({ gimmick: { threads: t } }) => [
      ['피해', '초록 해골 1개'], ['피할 시간', sec(t.telegraph)], ['묶이는 시간', sec(t.stun)],
      ['나오는 간격', `${sec(t.volley_cooldown)} 이상`],
    ],
    hit: '초록색 선 위에 있었을 때',
    stages: (b) => {
      const t = b.gimmick.threads;
      return [
        { kind: 'telegraph', name: '초록 선', frames: t.telegraph, say: '선 사이로 이동' },
        { kind: 'active', name: '붉은 실', frames: t.active + 5 * t.hand_gap, say: '사라질 때까지 대기' },
        { kind: 'recovery', name: '끝', frames: 50 },
      ];
    },
    scene: (b) => {
      const s = quiet(b, 1450, 1000);
      fixedThreads(s, b.gimmick.threads.volley_cooldown);
      return s;
    },
    starts: threadsStart, status: 'skulls',
    plays: { dodge: [{ at: 20, walk: 1100 }], hit: [] },
  },
  {
    id: 'fragments', group: 'gimmick', name: '영혼 조각',
    summary: '실에 맞고 4초쯤 뒤, 머리 위에서 영혼 조각 3개가 떨어집니다.',
    detail: '맞은 시점이 아니라 조각이 나올 때 서 있는 위치로 떨어집니다. 떨어지는 속도는 느리지만 하나만 맞아도 데미지가 큽니다.',
    dodge: ['조각이 보이면 옆으로 걸어서 피합니다.'],
    tip: '제단을 쓰려고 일부러 실에 맞았을 때도 조각은 떨어집니다.',
    facts: ({ gimmick: { threads: { fragments: f } } }) => [
      ['피해', `HP ${pct(f.damage)} (하나마다)`], ['나타나는 때', `실에 맞고 ${sec(f.delay)} 뒤`], ['개수', `${f.count}개`],
    ],
    sayAside: true, hit: '조각을 피하지 않았을 때',
    stages: (b) => {
      const { threads: t } = b.gimmick;
      return [
        { kind: 'telegraph', name: '실', frames: FIRST_HIT, say: '실에 맞음' },
        { kind: 'stun', name: '묶임', frames: t.stun },
        { kind: 'telegraph', name: '대기', frames: t.fragments.delay - t.stun, say: '잠시 후 조각 낙하' },
        { kind: 'active', name: '조각', frames: 230, say: '옆으로 피하기' },
      ];
    },
    tail: 0,
    scene: (b) => {
      const s = quiet(b, 1300, 900);
      fixedThreads(s, 700);
      return s;
    },
    starts: threadsStart, status: 'skulls',
    plays: { dodge: [{ at: 372, walk: 690 }], hit: [] },
  },
  {
    id: 'altar', how: '사용법', group: 'gimmick', name: '제단',
    summary: 'HP를 모두 회복하고 빨간 해골을 초록 해골로 되돌립니다.',
    detail: '실에 맞아 촛불이 필요한 만큼 켜지면 맵의 임의의 위치에 나타납니다. 해제하면 잠시 HP가 깎이지 않고 데미지도 올라갑니다.',
    dodge: ['제단이 나타나면 그 위로 이동합니다.', '제단 키(기본 N)를 연타합니다. 스킬을 쓰는 중이나 경직 중에도 누를 수 있지만, 공중에서는 안 됩니다.', '해제하기 전에 제단이 사라지면 잠시 뒤 다른 위치에 다시 나타납니다. 누른 횟수는 초기화됩니다.'],
    tip: 'HP가 넉넉할 때 촛불을 하나만 남기고 켜 두었다가, HP가 낮아지면 실에 한 번 더 맞아 제단을 부르는 방법도 있습니다. 영혼베기가 오면 촛불이 초기화되니 그 전에 써야 합니다.',
    note: '이 장면은 해골 2개로 시작해서 촛불 1개만으로 제단이 나타납니다.',
    facts: ({ gimmick: { altar: a, skulls, candle_fraction: half } }) => [
      ['필요한 촛불', Array.from({ length: skulls - 1 }, (_, i) => skulls - i)
        .map((n) => `해골 ${n}개면 ${Math.ceil(n * half)}개`).join(', ')],
      ['해제', `${a.taps}번 누르기`], ['회복', `HP ${pct(a.heal)}, 빨간 해골 모두`],
      ['해제한 뒤', `${sec(a.hp_lock_frames)} 동안 HP 고정, ${sec(a.buff_frames)} 동안 데미지 ${a.buff_damage_mult}배`],
      ['머무는 시간', sec(a.lifetime)],
    ],
    stages: (b) => {
      const { threads: t } = b.gimmick;
      return [
        { kind: 'telegraph', name: '실에 맞음', frames: FIRST_HIT, say: '실에 맞으면 촛불 1개 점등' },
        { kind: 'stun', name: '묶임', frames: t.stun, say: '제단 등장' },
        { kind: 'recovery', name: '이동', frames: 50, say: '제단으로 이동' },
        { kind: 'safe', name: '해제', frames: 77, say: '제단 키 연타' },
        { kind: 'safe', name: '회복', frames: 110, say: 'HP와 해골 회복' },
      ];
    },
    tail: 20,
    scene: (b) => {
      // 회복하는 모습이 보이도록, 보여 주기 전에 한 번 맞아 HP를 줄여 둔다
      const s = onlyBoss(b, 'forward_slash', 700, 810);
      Object.assign(s.patterns.find((p) => p.id === 'forward_slash'), { cooldown: NEVER, damage: 0.65 });
      s.gimmick.skulls = 2;
      fixedThreads(s, 700);
      return s;
    },
    seed: 9, starts: threadsStart, status: 'skulls',
    plays: { watch: [{ at: 224, to: 'altar' }, { at: 224, press: 'interact', every: 6 }] },
  },
  {
    id: 'scythe', how: '대처법', group: 'gimmick', name: '영혼베기',
    summary: '일정 시간마다 맵 전체를 베어 빨간 해골을 없앱니다.',
    detail: '피할 수 없는 공격입니다. HP와 초록 해골에는 영향이 없지만 빨간 해골은 모두 사라지고, 촛불과 제단도 초기화됩니다. 보스는 잠시 사라졌다가 돌아오며, 돌아온 직후에는 데미지를 받지 않습니다.',
    dodge: ['화면 위쪽에 표시되는 남은 시간을 확인합니다.', '빨간 해골이 있으면 시간이 다 되기 전에 제단으로 되돌립니다.'],
    tip: '남은 시간이 얼마 없을 때는 실에 맞지 않도록 주의하세요.',
    facts: ({ gimmick: { scythe, scythe_away: away, scythe_guard: guard } }) => [
      ['피해', '빨간 해골 전부'],
      ...scythe.map((s, i) => [scythe.length === 1 ? '간격' : i === 0 ? '처음 간격' : `보스 HP ${pct(scythe[i - 1].hp_above)} 이하`, sec(s.frames)]),
      ['보스가 사라지는 시간', sec(away)], ['그 뒤 피해 없음', sec(guard)],
    ],
    stages: () => [
      { kind: 'telegraph', name: '영혼베기 직전', frames: 90, say: '영혼베기 직전' },
      { kind: 'active', name: '영혼베기', frames: 40, say: '맵 전체 공격' },
      { kind: 'stun', name: '그 뒤', frames: 170, say: '빨간 해골 소멸' },
    ],
    scene: (b) => {
      const s = quiet(b, 1100, 900);
      s.gimmick.scythe = [{ hp_above: 0, frames: 900 }];
      fixedThreads(s, 620);
      return s;
    },
    starts: (snap) => snap.gimmick.scythe_left === 90, status: 'skulls',
    plays: { watch: [] },
  },
  {
    id: 'mist', group: 'gimmick', name: '독 안개',
    summary: '안개 안에 있으면 HP가 계속 깎입니다.',
    detail: '일정한 간격으로 맵의 임의의 위치에 생기고, 플레이어가 있는 자리에 생기기도 합니다. 공중에 생길 때도 있습니다.',
    dodge: ['안개가 생기면 밖으로 나옵니다.', '안개가 없어질 때까지 다른 자리에서 싸웁니다.'],
    tip: '오래 머물면 큰 공격에 맞은 것보다 HP를 더 잃을 수 있습니다.',
    facts: ({ mist: m }) => [
      ['피해', `1초마다 HP ${pct(m.damage_per_second)}`], ['나오는 간격', sec(m.interval)], ['머무는 시간', sec(m.duration)],
    ],
    hit: '안개 안에 계속 있었을 때',
    stages: (b) => [
      { kind: 'telegraph', name: '생김', frames: b.mist.telegraph, say: '안개 밖으로 이동' },
      { kind: 'active', name: '머무름', frames: b.mist.duration },
    ],
    tail: 30,
    scene: (b) => {
      const s = quiet(b, 1250, 850);
      s.mist = { ...b.mist, on_player_chance: 1 };
      return s;
    },
    starts: (snap) => snap.mists.some(Boolean),
    plays: { dodge: [{ at: 12, walk: 640 }], hit: [] },
  },

  {
    id: 'echo_attack', group: 'minion', source: 'echo_attack', name: '탐욕의 잔영',
    summary: '보스가 소환하는 잔영입니다. 가까이 오면 양옆을 공격합니다.',
    detail: '플레이어를 따라다닙니다. 처치할 수 있지만 두 번까지 되살아납니다.',
    dodge: ['공격 범위가 보이면 옆으로 벗어납니다.', '두 마리가 함께 붙으면 먼저 처치하는 것도 방법입니다.'],
    tip: '쓰러져 있는 잔영에 닿아도 데미지를 받습니다.',
    note: '장면에는 한 마리만 나오지만 실제로는 두 마리를 소환합니다.',
    hit: '옆으로 피하지 않았을 때',
    stages: minionStages('echo_attack', '옆으로 피하기'),
    scene: (b) => onlyMinion(b, 'summon_echo', 'echo_attack', 500, 850), starts: minionStarts('echo_attack'),
    plays: { dodge: [{ at: 2, away: 260 }, { at: 6, press: 'dash' }], hit: [] },
  },
  {
    id: 'super_knockback', group: 'minion', source: 'super_knockback', name: '스우: 슈퍼 넉백',
    summary: '스우 주변에 있으면 데미지를 받고 멀리 밀려납니다.',
    detail: '밀려난 곳에 붉은 실이나 뼈 파동이 있으면 이어서 맞을 수 있습니다. 스우는 처치할 수 없고 20초쯤 뒤 사라집니다.',
    dodge: ['공격 범위가 보이면 바깥으로 나갑니다.'],
    tip: '예고가 길어서 바로 움직이면 걸어서도 피할 수 있습니다.',
    hit: '범위 안에 있었을 때',
    stages: minionStages('super_knockback', '범위 밖으로 이동'),
    scene: (b) => onlyMinion(b, 'summon_lotus', 'super_knockback', 450, 850), starts: minionStarts('super_knockback'),
    plays: { dodge: [{ at: 12, away: 330 }], hit: [] },
  },
  {
    id: 'lotus_beam', group: 'minion', source: 'lotus_beam', name: '스우: 광선',
    summary: '스우가 바라보는 방향으로 광선을 쏩니다.',
    detail: '예고가 짧아 뒤로 물러나기는 어렵지만, 높이가 낮아서 뛰어넘을 수 있습니다. 스우는 처치할 수 없고 20초쯤 뒤 사라집니다.',
    dodge: ['광선이 나오기 직전에 점프하고, 공중에서 윗점프(기본 ↑+Space)로 넘습니다.'],
    tip: '스우 뒤쪽에 있으면 맞지 않습니다.',
    hit: '뛰어넘지 않았을 때',
    stages: minionStages('lotus_beam', '점프 후 윗점프'),
    scene: (b) => onlyMinion(b, 'summon_lotus', 'lotus_beam', 450, 850), starts: minionStarts('lotus_beam'),
    plays: { dodge: [{ at: 28, press: 'jump' }, { at: 34, press: 'up_jump' }], hit: [] },
  },
  {
    id: 'charge', group: 'minion', source: 'charge', name: '데미안: 돌진',
    summary: '데미안이 앞으로 빠르게 돌진합니다.',
    detail: '지나가는 길 전체에 데미지가 있고 거리가 길어서, 뒤로 물러나 피하기는 어렵습니다. 데미안은 처치할 수 없고 20초쯤 뒤 사라집니다.',
    dodge: ['돌진하기 직전에 점프하고, 공중에서 윗점프(기본 ↑+Space)로 넘습니다.'],
    tip: '화살표는 돌진이 닿는 거리입니다.',
    lane: true, hit: '뛰어넘지 않았을 때',
    stages: minionStages('charge', '점프 후 윗점프'),
    scene: (b) => onlyMinion(b, 'summon_damien', 'charge', 450, 950), starts: minionStarts('charge'),
    plays: { dodge: [{ at: 46, press: 'jump' }, { at: 52, press: 'up_jump' }], hit: [] },
  },
  {
    id: 'dive', group: 'minion', source: 'dive', name: '데미안: 낙하 공격',
    summary: '플레이어가 있는 자리로 순간이동해 칼을 내리꽂습니다.',
    detail: '나타난 뒤에는 따라오지 않으므로 옆으로 조금만 움직이면 피할 수 있습니다. 데미안은 처치할 수 없고 20초쯤 뒤 사라집니다.',
    dodge: ['데미안이 겹쳐서 나타나면 바로 옆으로 피합니다.'],
    tip: '한자리에서 계속 공격하고 있으면 맞기 쉽습니다.',
    hit: '제자리에 있었을 때',
    stages: minionStages('dive', '옆으로 피하기'),
    scene: (b) => onlyMinion(b, 'summon_damien', 'dive', 450, 950), starts: minionStarts('dive'),
    plays: { dodge: [{ at: 6, away: 190 }], hit: [] },
  },
];

const ACTIONS = { jump: 3, up_jump: 4, attack: 5, dash: 6, guard: 7, interact: 9 };

/** 정해 둔 동작을 한 프레임씩 입력으로 바꾼다. 상태를 보고 목적지까지 걷는 것 말고는 판단하지 않는다. */
export class Player {
  constructor(steps) {
    this.steps = steps;
    this.target = null;
    this.done = new Set();
  }

  /** `t`는 패턴이 시작된 뒤의 프레임. sim.tick에 넘길 [이동, 엎드리기, 누름]. */
  input(t, snap) {
    const { x } = snap.player;
    let crouch = false;
    let trigger = -1;
    this.steps.forEach((s, i) => {
      if (t < s.at) return;
      if (s.crouch) crouch ||= t < s.at + s.crouch;
      else if (s.press) {
        if (s.every ? (t - s.at) % s.every === 0 : t === s.at) trigger = ACTIONS[s.press];
      } else if (s.to === 'altar') {
        if (snap.gimmick.altar) this.target = snap.gimmick.altar.x;
      } else if (!this.done.has(i)) {
        this.done.add(i);
        this.target = this.#place(s, snap);
      }
    });
    const gap = this.target === null ? 0 : this.target - x;
    return [Math.abs(gap) < 12 ? 0 : Math.sign(gap), crouch, trigger];
  }

  #place(s, { player, boss, minions }) {
    if ('walk' in s) return s.walk;
    if ('go' in s) return boss.actor.x + boss.actor.facing * s.go;
    const from = minions.find(Boolean).actor.x;
    return from + (player.x >= from ? 1 : -1) * s.away;
  }
}

/** 패턴이 시작되기 전에 보여 줄 시간 */
export const LEAD = 40;

/** 장면을 처음부터 돌려 패턴이 시작되는 프레임을 찾는다. */
export function findStart(Sim, entry, bossJson) {
  const boss = entry.scene(bossJson);
  const sim = Sim.with_boss(entry.seed ?? 1, 'basic', JSON.stringify(boss));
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
