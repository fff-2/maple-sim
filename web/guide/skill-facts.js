// 스킬 정의에서 화면에 적을 수치를 읽는다. 전투 화면과 직업 도감이 함께 쓴다.
// 피해는 docs/의 표(scripts/build_docs.py)와 같게 `퍼센트 × 타수 × 반복 횟수`로 적는다.

import { COMMA, t, tn } from '../i18n/lang.js';

const TICK_HZ = 60;
const MAX_ROWS = 4;
/** 2초보다 짧으면 0.01초까지, 길면 0.1초까지 */
export const seconds = (frames) => t('{0}초', +(frames / TICK_HZ).toFixed(frames < 2 * TICK_HZ ? 2 : 1));
const percent = (ratio) => `${+(ratio * 100).toFixed(1)}%`;

/** 쿨타임. 없으면 빈 글. @param frames 쿨타임 감소를 넣은 값(전투의 full_cooldowns)이 있으면 그 값으로 적는다 */
export function cooldownOf(def, frames = def.charges?.recharge ?? def.cooldown ?? 0) {
  // 충전식 스킬의 cooldown은 이어서 쓸 때의 간격일 뿐이다
  if (def.charges) return t('{0}마다 충전, 최대 {1}번', seconds(frames), def.charges.max);
  return frames > 0 ? seconds(frames) : '';
}

const hits = (dmg, count) => t('{0}% × {1}타{2}', dmg.percent, dmg.hits, count > 1 ? t(' × {0}회', count) : '');

/** 같은 피해를 나눠 넣는 효과는 한 줄로 모은다. */
function fields(effects) {
  const rows = [];
  for (const e of effects.filter((x) => x.type === 'field')) {
    const same = rows.find((r) => r.dmg.percent === e.dmg.percent && r.dmg.hits === e.dmg.hits);
    if (same) same.count += e.count;
    else rows.push({ dmg: e.dmg, count: e.count, pair: e.per_sword_pair });
  }
  return rows.map(({ dmg, count, pair }) => `${pair ? t('검 2자루마다 ') : ''}${hits(dmg, count)}`);
}

/** 피해를 주는 효과의 [이름, 값] */
function damageRows(effects) {
  const rows = [];
  for (const e of effects) {
    if (e.type === 'damage') {
      rows.push([t('데미지'), hits(e.dmg) + (e.per_resource ? t(', 최대 {0}배', e.per_resource.max) : '')]);
      const strong = e.empowered;
      if (strong) rows.push([strong.dmg.label ? tn(strong.dmg.label) : t('강화'), t('{0}, {1}마다', hits(strong.dmg), seconds(strong.cooldown))]);
    }
    if (e.type === 'gather_swords' || e.type === 'per_sword_damage' || e.type === 'summon_swords') rows.push([t('데미지'), t('검마다 {0}', hits(e.dmg))]);
    if (e.type === 'shards') rows.push([t('데미지'), t('조각마다 {0}', hits(e.dmg))], [t('조각'), t('{0}개, 보스와 겹친 것만 맞음', e.count)]);
  }
  return [...rows, ...fields(effects).map((text, i) => [i ? t('이어서') : t('데미지'), text])];
}

/** 피해가 아닌 효과의 [이름, 값] */
function perkRows(e, classDef) {
  switch (e.type) {
    case 'buff': {
      const more = [
        e.resource_gain_mult > 1 && t('{0} 획득 {1}배', tn(classDef.resource.name), e.resource_gain_mult),
        e.extra_swords > 0 && t('검 {0}자루 더', e.extra_swords),
      ].filter(Boolean);
      return [[t('효과'), t('데미지 {0}배, {1}', e.damage_mult, seconds(e.frames))], ...(more.length ? [[t('추가 효과'), more.join(COMMA)]] : [])];
    }
    case 'mark': return [[t('효과'), t('보스가 받는 데미지 {0}배', e.damage_mult)]];
    case 'bind': return [[t('바인드'), `${seconds(e.frames)}${e.ignore_resist ? t(', 저항 무시') : ''}`]];
    case 'iframe': return [[t('무적'), seconds(e.frames)]];
    case 'damage_reduction': return [[t('받는 피해'), t('{0} 감소', percent(1 - e.mult))]];
    case 'barrier': return [[t('보호막'), t('받은 피해의 {0}, {1} 동안', percent(e.ratio), seconds(e.frames))]];
    case 'stance': return [[t('지속 시간'), seconds(e.frames)]];
    case 'cleanse': return [[t('면역'), seconds(e.frames)]];
    case 'summon_swords': return [[t('검'), t('{0}자루, {1} 동안', e.count, seconds(e.life))]];
    case 'dash': return [[t('거리'), `${Math.round((Math.abs(e.speed) * e.frames) / TICK_HZ)}px`]];
    case 'teleport': return [[t('거리'), `${Math.abs(e.distance)}px`]];
    case 'blink': return [[t('떠 있는 시간'), t('최대 {0}', seconds(e.float))]];
    default: return [];
  }
}

/** 화면에 적을 수치 [[이름, 값], ...]. 중요한 것부터 최대 네 줄. 데이터 파일과 sim.class_json() 어느 쪽의 정의든 된다. */
export function factsOf(def, classDef) {
  const { effects = [], sequence = [], hold } = def;
  const rows = [...damageRows(effects), ...damageRows(hold?.end_effects ?? []).map(([, text]) => [t('마무리'), text])];
  rows.push(...effects.flatMap((e) => perkRows(e, classDef)));
  if (sequence.length) {
    const name = (id) => tn(classDef.skills.find((s) => s.id === id).name).replace(/ VI$|Ⅵ$/, '');
    rows.push([t('켜는 버프'), sequence.map(name).join(COMMA)]);
  }
  if (def.iframe_while_casting) rows.push([t('쓰는 동안'), t('무적')]);
  if (hold) rows.push([t('누르는 시간'), t('최대 {0}', seconds(hold.max))]);
  if (def.cost) rows.push([t('소모'), `${tn(classDef.resource.name)} ${def.cost}`]);
  if (def.resource_on_hit) rows.push([t('맞히면'), `${tn(classDef.resource.name)} ${def.resource_on_hit}`]);
  return rows.slice(0, MAX_ROWS);
}
