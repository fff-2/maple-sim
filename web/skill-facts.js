// 스킬 정의에서 화면에 적을 수치를 읽는다. 전투 화면과 직업 도감이 함께 쓴다.
// 피해는 docs/의 표(scripts/build_docs.py)와 같게 `퍼센트 × 타수 × 반복 횟수`로 적는다.

const TICK_HZ = 60;
const MAX_ROWS = 4;
/** 순서를 이름으로 모두 적는 시퀀스의 최대 길이 */
const SHORT_SEQUENCE = 5;

/** 2초보다 짧으면 0.01초까지, 길면 0.1초까지 */
export const seconds = (frames) => `${+(frames / TICK_HZ).toFixed(frames < 2 * TICK_HZ ? 2 : 1)}초`;
const percent = (ratio) => `${+(ratio * 100).toFixed(1)}%`;

/** 쿨타임. 없으면 빈 글. @param frames 쿨타임 감소를 넣은 값(전투의 full_cooldowns)이 있으면 그 값으로 적는다 */
export function cooldownOf(def, frames = def.charges?.recharge ?? def.cooldown ?? 0) {
  // 충전식 스킬의 cooldown은 이어서 쓸 때의 간격일 뿐이다
  if (def.charges) return `${seconds(frames)}마다 충전, 최대 ${def.charges.max}번`;
  return frames > 0 ? seconds(frames) : '';
}

const hits = (dmg, count) => `${dmg.percent}% × ${dmg.hits}타${count > 1 ? ` × ${count}회` : ''}`;

/** 같은 피해를 나눠 넣는 효과는 한 줄로 모은다. */
function fields(effects) {
  const rows = [];
  for (const e of effects.filter((x) => x.type === 'field')) {
    const same = rows.find((r) => r.dmg.percent === e.dmg.percent && r.dmg.hits === e.dmg.hits);
    if (same) same.count += e.count;
    else rows.push({ dmg: e.dmg, count: e.count, pair: e.per_sword_pair });
  }
  return rows.map(({ dmg, count, pair }) => `${pair ? '검 2자루마다 ' : ''}${hits(dmg, count)}`);
}

/** 피해를 주는 효과의 [이름, 값] */
function damageRows(effects) {
  const rows = [];
  for (const e of effects) {
    if (e.type === 'damage') {
      rows.push(['데미지', hits(e.dmg) + (e.per_resource ? `, 최대 ${e.per_resource.max}배` : '')]);
      const strong = e.empowered;
      if (strong) rows.push([strong.dmg.label ?? '강화', `${hits(strong.dmg)}, ${seconds(strong.cooldown)}마다`]);
    }
    if (e.type === 'gather_swords' || e.type === 'per_sword_damage' || e.type === 'summon_swords') rows.push(['데미지', `검마다 ${hits(e.dmg)}`]);
    if (e.type === 'shards') rows.push(['데미지', `조각마다 ${hits(e.dmg)}`], ['조각', `${e.count}개, 보스와 겹친 것만 맞음`]);
  }
  return [...rows, ...fields(effects).map((text, i) => [i ? '이어서' : '데미지', text])];
}

/** 피해가 아닌 효과의 [이름, 값] */
function perkRows(e, classDef) {
  switch (e.type) {
    case 'buff': {
      const more = [
        e.resource_gain_mult > 1 && `${classDef.resource.name} 획득 ${e.resource_gain_mult}배`,
        e.extra_swords > 0 && `검 ${e.extra_swords}자루 더`,
      ].filter(Boolean);
      return [['효과', `데미지 ${e.damage_mult}배, ${seconds(e.frames)}`], ...(more.length ? [['추가 효과', more.join(', ')]] : [])];
    }
    case 'mark': return [['효과', `보스가 받는 데미지 ${e.damage_mult}배`]];
    case 'bind': return [['바인드', `${seconds(e.frames)}${e.ignore_resist ? ', 저항 무시' : ''}`]];
    case 'iframe': return [['무적', seconds(e.frames)]];
    case 'damage_reduction': return [['받는 피해', `${percent(1 - e.mult)} 감소`]];
    case 'barrier': return [['보호막', `받은 피해의 ${percent(e.ratio)}, ${seconds(e.frames)} 동안`]];
    case 'stance': return [['지속 시간', seconds(e.frames)]];
    case 'cleanse': return [['면역', seconds(e.frames)]];
    case 'summon_swords': return [['검', `${e.count}자루, ${seconds(e.life)} 동안`]];
    case 'dash': return [['거리', `${Math.round((Math.abs(e.speed) * e.frames) / TICK_HZ)}px`]];
    case 'teleport': return [['거리', `${Math.abs(e.distance)}px`]];
    case 'blink': return [['떠 있는 시간', `최대 ${seconds(e.float)}`]];
    default: return [];
  }
}

/** 화면에 적을 수치 [[이름, 값], ...]. 중요한 것부터 최대 네 줄. 데이터 파일과 sim.class_json() 어느 쪽의 정의든 된다. */
export function factsOf(def, classDef) {
  const { effects = [], sequence = [], hold } = def;
  const rows = [...damageRows(effects), ...damageRows(hold?.end_effects ?? []).map(([, text]) => ['마무리', text])];
  rows.push(...effects.flatMap((e) => perkRows(e, classDef)));
  if (sequence.length) {
    const name = (id) => classDef.skills.find((s) => s.id === id).name.replace(/ VI$/, '');
    rows.push(['순서', sequence.length <= SHORT_SEQUENCE ? sequence.map(name).join(', ') : `스킬 ${sequence.length}개를 차례로`]);
  }
  if (def.iframe_while_casting) rows.push(['쓰는 동안', '무적']);
  if (hold) rows.push(['누르는 시간', `최대 ${seconds(hold.max)}`]);
  if (def.cost) rows.push(['소모', `${classDef.resource.name} ${def.cost}`]);
  if (def.resource_on_hit) rows.push(['맞히면', `${classDef.resource.name} ${def.resource_on_hit}`]);
  return rows.slice(0, MAX_ROWS);
}
