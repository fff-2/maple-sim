// 직업 도감의 내용: 쓰는 법과, 시뮬레이터에서 그 스킬만 되풀이하게 하는 장면.
// 스킬의 설명은 skill-text.js, 수치는 skill-facts.js에 있다. 장면이 정말 그렇게 되는지는 tests/jobs.mjs가 확인한다.

import { bossStarts, onlyBoss, quiet } from './scene-kit.js';

/** 장면이 시작되는 프레임. 검을 뽑을 시간이 있고, 솔 헤카테가 짧은 장면에 끼어들지 않는다. */
const READY = 230;
/** 보스 공격이 닿는 프레임 (예고가 시작된 때부터) */
export const SLASH_HIT = 75;
export const BIND_HIT = 51;
export const SWING_HIT = 175;

/** 가만히 있는 보스 앞 */
const facing = (bossX, playerX) => ({ scene: (b) => quiet(b, bossX, playerX), start: READY });
const near = facing(1000, 800);
/** 보스가 멀어서 자동 스킬이 나가지 않는 자리 */
const alone = (playerX) => facing(1700, playerX);

/** 보스가 이 공격을 한 번 한다. */
const attacked = (id) => ({
  scene: (b) => Object.assign(onlyBoss(b, id, 760, 900), { idle_frames: [225, 225] }),
  starts: bossStarts(id),
});
const slashed = attacked('forward_slash');
const tied = attacked('bind_volley');

/** 장면 전에 검 여섯 자루를 뽑아 둔다. */
const swordsFrom = (first) => [0, 35, 70].map((d) => ({ at: first + d, skill: 'order' }));
const SWORDS = swordsFrom(-150);
/** 블로섬을 누를 때 검이 모두 보스에게서 떨어져 있도록 맞춘 때 */
const SPREAD = swordsFrom(-165);

const cast = (frames, name = '시전', say) => ({ kind: 'cast', name, frames, say });
const strike = (frames, name = '타격', say) => ({ kind: 'strike', name, frames, say });
const rest = (frames, name = '쉼', say) => ({ kind: 'rest', name, frames, say });
/** 남는 시간을 쉬는 칸으로 채워 길이를 맞춘다. */
const fill = (length, ...stages) => [...stages, rest(length - stages.reduce((sum, s) => sum + s.frames, 0))];

const find = (cls, id) => cls.skills.find((s) => s.id === id);
const motion = (s) => (s.startup ?? 0) + (s.active ?? 0) + (s.recovery ?? 0);
const fields = (s) => s.effects.filter((e) => e.type === 'field');
/** 지속 타격이 처음과 마지막으로 때리는 프레임 */
const firstHit = (s, f) => s.startup + f.delay - 2;
const lastHit = (s, f) => firstHit(s, f) + f.interval * (f.count - 1);

/** 한 번 때리는 스킬: 시전, 타격, 후딜 */
const single = (id, length) => (cls) => {
  const s = find(cls, id);
  return fill(length, cast(s.startup), strike(s.active), cast(s.recovery, '후딜'));
};
/** 지속 타격 하나짜리 스킬. 길이보다 오래 때리면 앞부분만 보여 준다. */
const lasting = (id, length, name) => (cls) => {
  const s = find(cls, id);
  const f = fields(s)[0];
  const from = firstHit(s, f);
  const to = Math.min(length, lastHit(s, f) + 1);
  return to < length ? fill(length, cast(from), strike(to - from, name)) : [cast(from), strike(length - from, name)];
};
/** 버프를 켜고 주력기를 이어 쓴다. */
const buffed = (id, length, from) => (cls) => {
  const frames = motion(find(cls, id));
  return [cast(frames, '버프'), rest(from - frames), strike(length - from, '디바이드')];
};
const divides = (from, until) => ({ at: from, skill: 'divide', every: 30, until });
const swings = (name) => (cls, id) => {
  const frames = motion(find(cls, id));
  return fill(100, ...name.map((n) => strike(frames, n)));
};

/** 시퀀스 안에서 이 스킬이 차지하는 프레임 */
function stepFrames(s) {
  if (s.free_cast) return 0;
  return s.sequence_frames ?? motion(s) + (s.hold ? s.hold.max - s.active : 0);
}
/** 시퀀스를 큰 구간으로 묶는다. ids는 그 구간의 마지막 스킬이다. */
function sequence(cls, id, parts) {
  const steps = [...find(cls, id).sequence];
  return parts.map(([lastId, kind, name]) => {
    const frames = steps.splice(0, steps.indexOf(lastId) + 1).reduce((sum, k) => sum + stepFrames(find(cls, k)), 0);
    return { kind, name, frames };
  });
}

/** 두 직업이 같이 쓰는 이동 항목. 직업마다 부르는 이름만 다르다. */
const moves = ({ air, up }) => [
  {
    id: 'walk', group: 'move', name: '걷기',
    line: '좌우로 걷습니다.', more: '스킬을 쓰는 동안에는 걸을 수 없고 몸을 돌릴 수도 없습니다.',
    how: ['거리를 조금씩 맞출 때는 걷고, 멀면 점프나 대시기를 씁니다.', '방향을 바꾼 다음 공격합니다.'],
    ...alone(750),
    plays: { use: [{ at: 0, move: 1, frames: 50 }, { at: 60, move: -1, frames: 50 }] },
    stages: () => [strike(50, '오른쪽'), rest(10), strike(50, '왼쪽'), rest(20)],
  },
  {
    id: 'jump', group: 'move', name: '점프',
    line: '제자리나 걷던 방향으로 뜁니다.', more: '키를 누르고 있으면 땅에 닿을 때마다 다시 뜁니다.',
    how: [`${air}나 ${up}를 쓰려면 먼저 뜁니다.`, '뛴 다음에도 공격할 수 있습니다.'],
    ...alone(750),
    plays: { use: [{ at: 0, press: 'jump' }] },
    stages: () => fill(70, strike(42, '점프')),
  },
  {
    id: 'air_jump', group: 'move', name: air, wide: true,
    line: '공중에서 한 번 더 뛰어 멀리 나갑니다.', more: '점프한 뒤 공중에서 점프를 누르면 나갑니다. 땅에 닿을 때까지 한 번만 쓸 수 있습니다.',
    how: ['맵을 가로지를 때는 점프하자마자 바로 이어 누릅니다.', '공중에서 스킬을 쓰는 중에도 누른 방향으로 나갑니다.'],
    ...alone(500),
    plays: { use: [{ at: 0, press: 'jump' }, { at: 14, press: 'jump' }] },
    stages: () => fill(110, cast(14, '점프'), strike(60, air)),
  },
  {
    id: 'up_jump', group: 'move', name: up, wide: true,
    line: '공중에서 위로 높이 솟습니다.', more: `공중에서 ↑와 점프를 함께 누릅니다. 쓰고 나면 땅에 닿을 때까지 ${air}를 쓸 수 없습니다.`,
    how: ['일반 점프로 넘을 수 없는 높은 공격을 피할 때 씁니다.', `멀리 가야 하면 ${air}를 먼저 쓰고 이어서 누릅니다.`],
    ...alone(700),
    plays: { use: [{ at: 0, press: 'jump' }, { at: 8, press: 'up_jump' }] },
    stages: () => fill(130, cast(8, '점프'), strike(92, up)),
  },
  {
    id: 'crouch', group: 'move', name: '엎드리기',
    line: '누르는 동안 몸을 낮춥니다.', more: '땅에서만 되고, 엎드린 채로는 걸을 수 없습니다.',
    how: ['머리 높이로 날아오는 해골을 피할 때 씁니다.', '해골이 지나가면 바로 일어나서 공격합니다.'],
    ...alone(750),
    plays: { use: [{ at: 0, crouch: 60 }] },
    stages: () => fill(80, strike(60, '엎드림')),
  },
];

/** 보스를 지나갔다가 돌아온다. 공격하는 중에도 이동기가 함께 나간다. */
const passing = (attack, dash) => ({
  scene: (b) => quiet(b, 1000, 868), start: READY,
  plays: { use: [
    { at: 0, skill: attack }, { at: 10, skill: dash },
    { at: 40, move: -1, frames: 2 }, { at: 44, skill: attack }, { at: 54, skill: dash },
  ] },
  stages: () => [cast(10, '공격'), strike(14, '이동'), rest(20), cast(10, '공격'), strike(14, '이동'), rest(22)],
});

/** 막는 스킬: 보스가 베는 때까지를 앞에 둔다. */
const blocking = (length, at) => () => fill(length, rest(at, '예고'), cast(SLASH_HIT - at, '대비'), strike(20, '베기'));
const COMPARE = { use: '썼을 때', plain: '안 썼을 때' };

const BASIC = {
  id: 'basic', title: '베기와 대시로 싸우는 기본 직업',
  intro: '스킬이 세 개뿐이라 보스 패턴을 익히기 좋습니다. 공격이 짧아서 보스 옆에 붙어 있어야 하고, 피하는 것도 대시와 점프로 합니다.',
  traits: [
    { name: '베면서 대시하기', text: '대시는 베는 동작을 끊지 않습니다. 베자마자 대시하면 때리면서 자리를 옮길 수 있습니다.', skills: ['attack', 'dash'] },
    { name: '무적 아끼기', text: '무적은 쿨타임이 깁니다. 걸어서 피할 수 있는 공격에는 쓰지 말고, 피할 자리가 없을 때 씁니다.', skills: ['guard'] },
  ],
  groups: [{ id: 'move', name: '이동' }, { id: 'skill', name: '스킬' }],
  entries: [
    ...moves({ air: '공중 점프', up: '윗점프' }),
    {
      id: 'attack', group: 'skill', skill: 'attack',
      how: ['보스 옆에 붙어서 계속 누르고 있습니다.', '베는 동안에는 걸을 수 없으니 보스가 예고를 시작하면 손을 떼고 움직입니다.'],
      ...facing(1000, 850),
      plays: { use: [{ at: 0, skill: 'attack', every: 30, until: 60 }] },
      stages: (cls) => swings(['베기', '베기', '베기'])(cls, 'attack'),
    },
    {
      id: 'dash', group: 'skill', skill: 'dash',
      how: ['보스를 통과하니 등 뒤로 넘어갈 때 씁니다.', '벤 다음 바로 누르면 때리면서 움직입니다.', '공중에서는 나가지 않습니다.'],
      ...passing('attack', 'dash'),
    },
    {
      id: 'guard', group: 'skill', skill: 'guard',
      how: ['공격이 닿기 직전에 누릅니다.', '베는 중에도 바로 나갑니다.', '묶이거나 굳은 다음에는 쓸 수 없으니 맞기 전에 씁니다.'],
      ...slashed, playNames: COMPARE,
      plays: { use: [{ at: 50, skill: 'guard' }], plain: [] },
      stages: blocking(150, 50),
    },
  ],
};

const ADELE = {
  id: 'adele', title: '에테르로 검을 부리는 검사',
  intro: '에테르로 검을 뽑아 보스에게 날려 보내고, 본체는 디바이드로 계속 때립니다. 사거리가 길고 이동기가 많습니다. 버프와 큰 스킬을 한꺼번에 쓰는 극딜에서 데미지가 몰립니다.',
  traits: [
    { name: '에테르와 검', text: '디바이드로 때리면 에테르가 찹니다. 에테르를 써서 검을 뽑으면 검이 알아서 보스를 오가며 때립니다.', skills: ['divide', 'order'] },
    { name: '모아서 터뜨리기', text: '게더링으로 흩어진 검을 한곳에 모은 다음 블로섬으로 터뜨립니다. 모으지 않고 터뜨리면 대부분 빗나갑니다.', skills: ['gathering', 'bloom'] },
    { name: '극딜 모으기', text: '극딜 시퀀스 하나로 버프, 묶기, 큰 스킬이 순서대로 나갑니다. 도중에는 다이크로만 끊을 수 있어서 안전할 때 눌러야 합니다.', skills: ['burst', 'semi_burst', 'dike'] },
    { name: '저절로 나가는 스킬', text: '크리에이션과 샤드는 디바이드나 트레드를 맞히면 함께 나갑니다. 솔 헤카테는 보스가 가까우면 혼자 나갑니다.', skills: ['creation', 'shard', 'hecate'] },
  ],
  groups: [
    { id: 'move', name: '이동' }, { id: 'main', name: '주력' }, { id: 'sword', name: '검' }, { id: 'burst', name: '극딜' },
    { id: 'guard', name: '묶기와 생존' }, { id: 'buff', name: '버프' }, { id: 'auto', name: '자동' },
  ],
  entries: [
    ...moves({ air: '볼트', up: '윗볼트' }),
    {
      id: 'glint', group: 'move', skill: 'glint',
      how: ['디바이드를 쓰면서 같이 눌러 때리면서 움직입니다.', '보스를 통과하니 등 뒤로 넘어갈 때 씁니다.'],
      ...passing('divide', 'glint'),
    },
    {
      id: 'feather', group: 'move', skill: 'feather', wide: true,
      how: ['보스 앞에서 급히 빠질 때 씁니다.', '디바이드를 쓴 직후에도 후딜을 끊고 나갑니다.', '에테르가 조금 듭니다.'],
      ...facing(1100, 900),
      plays: { use: [{ at: 0, skill: 'divide' }, { at: 12, skill: 'feather' }] },
      stages: (cls) => fill(90, cast(12, '디바이드'), strike(motion(find(cls, 'feather')), '뒤로')),
    },
    {
      id: 'blink', group: 'move', skill: 'blink', wide: true,
      how: ['공중에서 키를 누르고 있으면 떠 있고, 떼면 내려옵니다. 떠 있는 동안에도 공격할 수 있습니다.', '떠 있는 동안에는 점프가 나가지 않습니다.', '땅에서 쓰면 어디로 갈지 고를 수 없습니다.'],
      ...facing(1000, 700), seed: 17,
      playNames: { use: '공중에서', plain: '땅에서' },
      plays: {
        use: [{ at: 0, press: 'jump' }, { at: 16, skill: 'blink', float: 120 }, divides(40, 100)],
        plain: [{ at: 16, skill: 'blink' }],
      },
      stages: () => [cast(16, '준비'), strike(120, '블링크'), rest(44)],
    },
    {
      id: 'divide', group: 'main', skill: 'divide',
      how: ['보스가 앞에 있으면 계속 누르고 있습니다.', '쿨타임이 돌아오면 첫 타가 강화 디바이드로 바뀝니다.', '때린 직후에 오더를 누르면 후딜이 줄어듭니다.'],
      note: '첫 타에 크리에이션과 샤드가 함께 나갑니다.',
      ...near,
      plays: { use: [divides(0, 60)] },
      stages: (cls) => swings(['강화', '보통', '보통'])(cls, 'divide'),
    },
    {
      id: 'tread', group: 'main', skill: 'tread',
      how: ['공중에서 누르면 바로 바닥으로 내려찍습니다.', '볼트로 보스에게 붙은 다음 빨리 내려올 때 씁니다.', '앞뒤를 모두 때립니다.'],
      note: '크리에이션과 샤드가 함께 나갑니다.',
      ...facing(1000, 850),
      plays: { use: [{ at: 0, press: 'jump' }, { at: 14, skill: 'tread' }] },
      stages: (cls) => {
        const s = find(cls, 'tread');
        return fill(90, cast(14, '점프'), cast(s.startup), strike(s.active), cast(s.recovery, '후딜'));
      },
    },
    {
      id: 'territory', group: 'main', skill: 'territory',
      how: ['쿨타임이 돌 때마다 씁니다.', '깐 자리에 남아서 때리니 보스가 바로 움직이지 않을 때 깝니다.', '깔고 나면 오더로 후딜을 끊을 수 있습니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'territory' }] },
      stages: lasting('territory', 100),
    },
    {
      id: 'grave', group: 'main', skill: 'grave',
      how: ['전투를 시작하면 먼저 맞혀 둡니다. 표식은 오래 남습니다.', '표식이 있으면 게더링을 쓸 때 검이 보스에게 모입니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'grave' }] },
      stages: single('grave', 90),
    },
    {
      id: 'order', group: 'sword', skill: 'order',
      how: ['에테르가 가득 차면 씁니다. 크리에이션이 에테르가 많을수록 세서 미리 다 쓰면 손해입니다.', '검이 최대일 때 쓰면 가장 오래된 검이 새 검으로 바뀝니다.', '디바이드 뒤에 눌러 후딜을 끊습니다.'],
      ...near,
      plays: { use: [0, 32, 64].map((at) => ({ at, skill: 'order' })) },
      stages: () => [strike(32, '두 자루'), strike(32, '네 자루'), strike(116, '여섯 자루')],
    },
    {
      id: 'gathering', group: 'sword', skill: 'gathering',
      how: ['블로섬 바로 앞에 씁니다.', '표식이 있으면 보스에게, 없으면 내게 모입니다. 표식이 없으면 보스 옆에 붙어서 씁니다.', '검이 모이는 길에 보스가 있으면 맞습니다.'],
      ...near,
      plays: { use: [...SWORDS, { at: 0, skill: 'gathering' }] },
      stages: (cls) => {
        const s = find(cls, 'gathering');
        return fill(110, cast(s.startup), strike(12, '모으기'), rest(s.effects[0].hold, '멈춤'));
      },
    },
    {
      id: 'bloom', group: 'sword', skill: 'bloom',
      how: ['게더링으로 검을 모은 다음 바로 씁니다.', '누르고 조금 뒤에 터지니 보스가 움직이기 전에 씁니다.', '검이 여섯 자루일 때 가장 셉니다.'],
      ...facing(1000, 850), playNames: { use: '모아서 쓰기', plain: '그냥 쓰기' },
      plays: {
        use: [...SPREAD, { at: 0, skill: 'gathering' }, { at: 18, skill: 'bloom' }],
        plain: [...SPREAD, { at: 18, skill: 'bloom' }],
      },
      stages: (cls) => {
        const [gathering, bloom] = ['gathering', 'bloom'].map((id) => find(cls, id));
        const from = motion(gathering);
        return fill(140, cast(from, '게더링'), cast(bloom.startup + bloom.effects[0].delay - 2, '블로섬'), strike(14, '폭발'));
      },
    },
    {
      id: 'storm', group: 'burst', skill: 'storm', wide: true,
      how: ['검을 여섯 자루 뽑고 씁니다. 누를 때의 검 수로 데미지가 정해집니다.', '나를 따라다니니 보스 곁에 머뭅니다.'],
      note: '앞부분만 보여 줍니다.',
      ...near,
      plays: { use: [...SWORDS, { at: 0, skill: 'storm' }] },
      stages: lasting('storm', 180, '스톰'),
    },
    {
      id: 'restore', group: 'burst', skill: 'restore',
      how: ['극딜을 시작할 때 다른 버프와 함께 켭니다.', '켜져 있는 동안 검을 더 뽑을 수 있고 에테르도 빨리 찹니다. 오더를 자주 씁니다.', '내 둘레를 때리니 보스 곁에 머뭅니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'restore' }, divides(36, 126), ...[70, 102, 134].map((at) => ({ at, skill: 'order' }))] },
      stages: (cls) => {
        const s = find(cls, 'restore');
        const from = firstHit(s, fields(s)[0]);
        return [cast(from), strike(160 - from, '둘레 타격과 버프')];
      },
    },
    {
      id: 'infinite', group: 'burst', skill: 'infinite',
      how: ['검이 보스를 따라가니 내가 멀리 피해도 계속 때립니다.', '극딜 앞쪽에서 켭니다. 시전하는 동안은 무적입니다.'],
      note: '앞부분만 보여 줍니다.',
      ...near,
      plays: { use: [{ at: 0, skill: 'infinite' }] },
      stages: lasting('infinite', 240, '인피니트'),
    },
    {
      id: 'marker', group: 'burst', skill: 'marker',
      how: ['조각은 내 좌우로 떨어집니다. 보스에게 겹치게 서서 써야 많이 맞습니다.', '늦게 떨어지니 보스를 묶은 다음에 씁니다.'],
      ...facing(1000, 940),
      plays: { use: [{ at: 0, skill: 'marker' }] },
      stages: (cls) => {
        const s = find(cls, 'marker');
        const at = s.startup + s.effects[0].delay - 2;
        return fill(110, cast(motion(s)), rest(at - motion(s), '낙하'), strike(12));
      },
    },
    {
      id: 'ruin', group: 'burst', skill: 'ruin', wide: true,
      how: ['쓴 자리에 남아서 두 번에 걸쳐 때립니다. 보스를 묶고 쓰면 다 맞습니다.', '깔아 두고 디바이드를 이어 씁니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'ruin' }] },
      stages: (cls) => {
        const s = find(cls, 'ruin');
        const [a, b] = fields(s);
        const [a0, a1, b0, b1] = [firstHit(s, a), lastHit(s, a) + 1, firstHit(s, b), lastHit(s, b) + 1];
        return fill(275, cast(a0), strike(a1 - a0, '첫 검들'), rest(b0 - a1, '다음 검'), strike(b1 - b0, '둘째 검들'));
      },
    },
    {
      id: 'einheit', group: 'burst', skill: 'einheit', wide: true,
      how: ['보스를 묶은 다음에 씁니다.', '시전하는 동안은 무적이라 급할 때 공격을 넘기는 데도 씁니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'einheit' }] },
      stages: (cls) => {
        const s = find(cls, 'einheit');
        const [from, to] = [firstHit(s, fields(s)[0]), lastHit(s, fields(s)[0]) + 1];
        return fill(motion(s) + 35, cast(from), strike(to - from), cast(motion(s) - to, '후딜'));
      },
    },
    {
      id: 'maestro', group: 'burst', skill: 'maestro', wide: true,
      how: ['보스를 직접 묶으니 다른 묶기가 끝난 다음에 씁니다.', '시전이 길지만 그동안 무적입니다. 마지막 연격까지 끊지 않습니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'maestro' }] },
      stages: (cls) => {
        const s = find(cls, 'maestro');
        const [a, b, c] = fields(s);
        const [a0, b1, c0, c1] = [firstHit(s, a), lastHit(s, b) + 1, firstHit(s, c), lastHit(s, c) + 1];
        return fill(c1 + 40, cast(a0), strike(b1 - a0, '첫 연격'), cast(c0 - b1, '기 모으기'), strike(c1 - c0, '마지막 연격'));
      },
    },
    {
      id: 'ruefe', group: 'burst', skill: 'ruefe',
      how: ['끝까지 누르고 있습니다. 떼면 마무리 타격이 나가면서 끝납니다.', '누르는 동안 게더링과 블로섬을 같이 쓸 수 있습니다.', '받는 피해가 줄고 밀리지 않지만 무적은 아닙니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'ruefe', hold: 250 }] },
      stages: (cls) => {
        const s = find(cls, 'ruefe');
        const end = s.hold.end_effects[0];
        return fill(290, cast(s.startup), strike(s.hold.max, '누르기'), strike(end.delay + end.interval * (end.count - 1), '마무리'));
      },
    },
    {
      id: 'semi_burst', group: 'burst', skill: 'semi_burst', wide: true,
      how: ['루인이 돌아올 때마다 씁니다. 루인이 쿨타임이면 나가지 않습니다.', '검을 먼저 뽑아 둡니다.', '극딜이 곧 돌아오면 아껴 둡니다.'],
      ...near,
      plays: { use: [...SWORDS, { at: 0, skill: 'semi_burst' }] },
      stages: (cls) => {
        const parts = sequence(cls, 'semi_burst', [['storm', 'cast', '표식과 묶기'], ['marker', 'strike', '마커'], ['ruin', 'strike', '루인']]);
        const ruin = find(cls, 'ruin');
        return [...parts, strike(lastHit(ruin, fields(ruin)[1]) + 1 - motion(ruin), '남은 타격'), rest(20)];
      },
    },
    {
      id: 'burst', group: 'burst', skill: 'burst', wide: true,
      how: ['검 여섯 자루를 뽑고, 보스와 가까이 있을 때 누릅니다.', '쿨타임인 스킬은 건너뜁니다. 중요한 스킬이 다 돌아온 다음에 씁니다.', '위험하면 다이크로 끊습니다. 끊으면 남은 스킬은 나가지 않습니다.'],
      ...near,
      plays: { use: [...SWORDS, { at: 0, skill: 'burst' }] },
      stages: (cls) => [
        ...sequence(cls, 'burst', [
          ['nobility', 'cast', '버프'], ['squall', 'cast', '묶기'], ['einheit', 'strike', '아인하이트'], ['ruin', 'strike', '마커와 루인'],
          ['territory', 'strike', '블로섬'], ['maestro', 'strike', '마에스트로'], ['ruefe', 'strike', '뤼페'],
        ]),
        rest(40),
      ],
    },
    {
      id: 'squall', group: 'guard', skill: 'squall',
      how: ['큰 스킬을 쓰기 직전에 묶습니다.', '한 번 묶으면 저항이 생겨 에르다 노바로도 한동안 묶을 수 없습니다.'],
      ...slashed,
      plays: { use: [{ at: 10, skill: 'squall' }] },
      stages: (cls) => {
        const s = find(cls, 'squall');
        return [rest(10, '예고'), cast(s.startup), strike(190 - s.startup - 10, '묶임')];
      },
    },
    {
      id: 'erda_nova', group: 'guard', skill: 'erda_nova',
      how: ['다른 스킬을 쓰는 중에도 나갑니다.', '위험한 공격이 보이면 바로 눌러 끊습니다.', '스콜과 저항을 같이 쓰니 연달아 쓰지 않습니다.'],
      ...slashed,
      plays: { use: [{ at: 20, skill: 'erda_nova' }] },
      stages: () => [rest(20, '예고'), strike(140, '묶임')],
    },
    {
      id: 'styx', group: 'guard', skill: 'styx',
      how: ['저항이 있어도 묶입니다. 스콜이 끝난 다음에 이어 씁니다.', '다른 스킬을 쓰는 중에도 나갑니다.'],
      ...slashed,
      plays: { use: [{ at: 20, skill: 'styx' }] },
      stages: () => [rest(20, '예고'), strike(140, '묶임')],
    },
    {
      id: 'dike', group: 'guard', skill: 'dike',
      how: ['공격이 닿기 직전에 누릅니다. 다른 스킬을 쓰는 중에도 바로 나갑니다.', '필요한 만큼만 누르고 뗍니다. 일찍 떼면 쿨타임이 줄어듭니다.', '무적은 처음 잠깐이고, 그 뒤에는 받는 피해만 줄어듭니다.'],
      ...slashed, playNames: COMPARE,
      plays: { use: [{ at: 50, skill: 'dike', hold: 40 }], plain: [] },
      stages: blocking(150, 50),
    },
    {
      id: 'nobility', group: 'guard', skill: 'nobility',
      how: ['맞은 피해의 일부가 보호막으로 바뀝니다. 연달아 맞을 때 좋습니다.', '첫 공격은 그대로 맞으니 큰 공격은 따로 피합니다.'],
      note: '속박에 맞으면서 생긴 보호막이 다음 낫의 피해를 덜어 줍니다.',
      ...tied,
      plays: { use: [{ at: 10, skill: 'nobility' }] },
      stages: (cls) => {
        const frames = motion(find(cls, 'nobility'));
        return fill(215, rest(10, '예고'), cast(frames), rest(BIND_HIT - 10 - frames, '속박 전'), strike(SWING_HIT - BIND_HIT, '보호막'), strike(12, '낫'));
      },
    },
    {
      id: 'body_of_steel', group: 'guard', skill: 'body_of_steel',
      how: ['밀리면 안 되는 극딜 중에 켜 둡니다.', '피해는 그대로 받으니 HP를 보고 씁니다.', '붉은 실에 맞아 굳는 것은 막지 못합니다.'],
      ...slashed, playNames: COMPARE,
      plays: { use: [{ at: 0, skill: 'body_of_steel' }, divides(36, 126)], plain: [divides(36, 126)] },
      stages: (cls) => {
        const frames = motion(find(cls, 'body_of_steel'));
        return fill(160, cast(frames), rest(SLASH_HIT - frames, '예고'), strike(20, '베기'));
      },
    },
    ...[['will_of_erda', 200], ['lef_will', 200]].map(([id, length]) => ({
      id, group: 'guard', skill: id,
      how: {
        will_of_erda: ['속박에 묶이면 바로 씁니다.', '면역이 길어서 이어지는 낫에도 밀리지 않습니다.', '붉은 실에 맞아 굳은 동안에는 쓸 수 없습니다.'],
        lef_will: ['에르다의 의지가 쿨타임일 때 씁니다.', '면역이 짧습니다. 풀리면 바로 자리를 옮깁니다.', '붉은 실에 맞아 굳은 동안에는 쓸 수 없습니다.'],
      }[id],
      ...tied, playNames: COMPARE,
      plays: { use: [{ at: 100, skill: id }], plain: [] },
      stages: () => fill(length, rest(BIND_HIT, '예고'), cast(100 - BIND_HIT, '묶임'), strike(SWING_HIT - 100, '해제'), cast(12, '낫')),
    })),
    {
      id: 'aura_weapon', group: 'buff', skill: 'aura_weapon',
      how: ['극딜을 시작할 때 켭니다. 극딜 시퀀스에도 들어 있습니다.', '켜 둔 동안 때리면 검기가 함께 나갑니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'aura_weapon' }, divides(36, 96)] },
      stages: buffed('aura_weapon', 130, 36),
    },
    {
      id: 'overdrive', group: 'buff', skill: 'overdrive',
      how: ['극딜을 시작할 때 켭니다. 극딜 시퀀스에도 들어 있습니다.', '켜 둔 동안 쉬지 않고 때려야 매직 서킷 스톰이 계속 나갑니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'overdrive' }, divides(36, 126)] },
      stages: buffed('overdrive', 160, 36),
    },
    {
      id: 'blessing', group: 'buff', skill: 'blessing',
      how: ['다른 버프를 켠 다음 큰 스킬 바로 앞에 켭니다.', '극딜 시퀀스에도 들어 있습니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'blessing' }, divides(24, 84)] },
      stages: buffed('blessing', 120, 24),
    },
    {
      id: 'race_of_god', group: 'buff', skill: 'race_of_god',
      how: ['극딜을 시작할 때 다른 버프와 함께 켭니다.', '극딜 시퀀스에도 들어 있습니다.'],
      ...near,
      plays: { use: [{ at: 0, skill: 'race_of_god' }, divides(24, 84)] },
      stages: buffed('race_of_god', 120, 24),
    },
    {
      id: 'creation', group: 'auto', skill: 'creation',
      how: ['디바이드나 트레드를 맞히면 저절로 나갑니다.', '에테르가 많이 남아 있을수록 검이 많이 나갑니다. 오더로 에테르를 바닥내지 않습니다.'],
      ...near,
      plays: { use: [divides(0, 90)] },
      stages: () => [strike(30, '크리에이션'), rest(60, '쿨타임'), strike(30, '크리에이션')],
    },
    {
      id: 'shard', group: 'auto', skill: 'shard',
      how: ['디바이드나 트레드를 맞히면 저절로 나갑니다.', '따로 신경 쓸 것 없이 계속 때리면 됩니다.'],
      ...near,
      plays: { use: [divides(0, 30)] },
      stages: () => [strike(40, '샤드'), rest(50)],
    },
    {
      id: 'hecate', group: 'auto', skill: 'hecate',
      how: ['보스가 가까우면 가만히 있어도 나갑니다.', '피하는 중에도 보스와 너무 멀어지지 않으면 계속 때립니다.'],
      ...near, start: 180,
      plays: { use: [] },
      stages: () => [rest(30, '대기'), strike(30, '솔 헤카테'), rest(50)],
    },
    {
      id: 'aura_wave', group: 'auto', skill: 'aura_wave',
      how: ['오라 웨폰을 켜 두고 때리면 나갑니다.', '앞으로만 나가니 보스를 보고 때립니다.'],
      ...near,
      plays: { use: [{ at: -40, skill: 'aura_weapon' }, divides(0, 60)] },
      stages: () => [strike(30, '검기'), rest(70, '디바이드')],
    },
    {
      id: 'spell_storm', group: 'auto', skill: 'spell_storm',
      how: ['매직 서킷 풀드라이브를 켜 두고 때리면 나갑니다.', '손을 멈추면 나가지 않으니 디바이드를 계속 씁니다.'],
      ...near,
      plays: { use: [{ at: -40, skill: 'overdrive' }, divides(0, 120)] },
      stages: () => [strike(60, '첫 번째'), strike(60, '두 번째'), strike(40, '세 번째')],
    },
  ],
};

export const JOBS = [BASIC, ADELE];
