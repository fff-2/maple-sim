// 직업 도감. 스킬 하나만 쓰는 장면을 시뮬레이터로 되풀이해 보여준다.
// 장면과 소개 글은 jobs-data.js, 스킬 설명은 skill-text.js, 수치는 skill-facts.js에 있다.
import { iconOf, isClosed, layoutFor } from '../game/classes.js';
import { $, element, factList, listGroup, openGuide, statList } from './guide.js';
import { keyLabel } from '../game/input.js';
import { t, tn } from '../i18n/lang.js';
import { JOBS } from './jobs-data.js';
import { motes } from '../draw/motes.js';
import { cooldownOf, factsOf, seconds } from './skill-facts.js';
import { textOf } from './skill-text.js';

const ART = {
  basic: ['./art/basic.webp', '검을 어깨에 걸치고 돌아보는 갈색 머리의 검사', motes(['#ffe2a8', '#ffab4a'])],
  adele: ['./art/adele.webp', '푸른 검을 앞에 세우고 등 뒤에 에테르 검 여섯 자루를 띄운 은발의 기사', motes(['#dff6ff', '#4fb8ff'])],
};

openGuide((defs) => {
  let job = null;
  let classDef = null;
  const skillOf = (entry) => classDef.skills.find((s) => s.id === entry.skill);
  const nameOf = (entry) => entry.name ? t(entry.name) : tn(skillOf(entry).name);
  const hashOf = (entry) => `${job.id}/${entry.id}`;

  $('jobs').append(...JOBS.map((j) => {
    const button = element('button');
    const face = Object.assign(element('img'), { src: `./art/${j.id}-small.webp`, alt: '' });
    button.append(face, tn(defs(j.id).classDef.name));
    button.dataset.job = j.id;
    button.addEventListener('click', () => { location.hash = j.id; });
    return button;
  }));

  /** 스킬 그림과 처음 정해진 키, 이름이 있는 단추 */
  function skillButton(entry) {
    const button = element('button');
    button.dataset.hash = hashOf(entry);
    const icon = element('span');
    icon.innerHTML = iconOf(entry.skill ?? entry.id);
    const key = keyOf(entry);
    if (key) icon.append(element('kbd', '', key));
    button.append(icon, nameOf(entry));
    return button;
  }

  /** 글 속의 [id]를 그 항목의 링크로 바꾼다. 키는 `seen`에 없는 처음 한 번만 적는다. */
  function prose(tag, text, seen) {
    const el = element(tag);
    el.append(...t(text).split(/\[(\w+)\]/).map((part, i) => {
      if (i % 2 === 0) return part;
      const entry = job.entries.find((e) => e.id === part);
      const link = Object.assign(element('a', 'link', nameOf(entry).replace(/ VI$|Ⅵ$/, '')), { href: `#${hashOf(entry)}` });
      const key = seen.has(part) ? '' : keyOf(entry);
      seen.add(part);
      if (key) link.prepend(element('kbd', '', key));
      return link;
    }));
    return el;
  }

  function changeJob(next) {
    job = next;
    ({ classDef } = defs(job.id));
    const of = (group) => job.entries.filter((e) => e.group === group.id);
    for (const button of $('jobs').children) button.setAttribute('aria-pressed', button.dataset.job === job.id);
    $('intro').dataset.hash = job.id;
    $('list').replaceChildren(...job.groups.map((g) => listGroup(g, of(g), nameOf, hashOf)));

    $('job-name').textContent = tn(classDef.name);
    $('job-intro').textContent = isClosed(job.id) ? t('{0} 아직 준비 중이라 전투에서는 고를 수 없습니다.', t(job.intro)) : t(job.intro);
    const { resource, action_slots: slots } = classDef;
    const guard = classDef.skills.find((s) => s.id === slots.guard);
    $('job-facts').replaceChildren(...statList([
      ...(resource.max > 0 ? [[tn(resource.name), t('최대 {0}', resource.max)]] : []),
      [guard.name === '무적' ? t('무적기') : t('무적기 ({0})', tn(guard.name)), t('{0}마다', cooldownOf(guard))],
    ]));
    $('traits').replaceChildren(...job.traits.map((trait) => {
      const box = element('div');
      const body = element('div');
      const seen = new Set();
      body.append(...[trait.text].flat().map((part) => {
        if (!Array.isArray(part)) return prose('p', part, seen);
        const list = element(trait.ordered ? 'ol' : 'ul');
        list.append(...part.map((text) => prose('li', text, seen)));
        return list;
      }));
      box.append(element('b', '', t(trait.name)), body);
      return box;
    }));
    $('skill-groups').replaceChildren(...job.groups.map((g) => {
      const box = element('div');
      const tiles = element('div', 'tiles');
      tiles.append(...of(g).map((e) => skillButton(e)));
      box.append(element('h4', '', t(g.name)), tiles);
      return box;
    }));
  }

  /** 직접 누르는 스킬이면 처음 정해진 키 */
  function keyOf(entry) {
    const { bindings } = layoutFor(classDef);
    const code = entry.skill && bindings.find((b) => b.type === 'skill' && b.id === entry.skill)?.code;
    return code ? keyLabel(code) : '';
  }

  return {
    book(hash) {
      const [id, skill] = hash.split('/');
      const next = JOBS.find((j) => j.id === id) ?? JOBS[0];
      if (next !== job) changeJob(next);
      const entry = job.entries.find((e) => e.id === skill) ?? null;
      return { key: job.id, entries: job.entries, entry, job: job.id };
    },
    hashOf,
    nameOf,
    stagesOf: (entry) => entry.stages(classDef),
    near: (entry) => !entry.wide,
    plays: {},
    overview() {
      document.title = t('{0} - 직업 도감', tn(classDef.name));
      const [src, label, draw] = ART[job.id];
      if ($('picture').getAttribute('src') !== src) $('picture').src = src;
      $('picture').alt = t(label);
      return draw;
    },

    write(entry) {
      const name = nameOf(entry);
      const def = skillOf(entry);
      const { line, more } = def ? textOf(job.id, entry.skill) : entry;
      const cooldown = def ? cooldownOf(def) : '';
      const key = keyOf(entry);
      document.title = `${name} - ${tn(classDef.name)}`;
      $('name').textContent = name;
      $('summary').textContent = t(line);
      $('detail').textContent = t(more);
      $('dodge').replaceChildren(...entry.how.map((text) => element('li', '', t(text))));
      const facts = def ? [...(key ? [[t('기본 키'), key]] : []), ...(cooldown ? [[t('쿨타임'), cooldown]] : []), ...factsOf(def, classDef)] : entry.facts?.(classDef) ?? [];
      $('facts').replaceChildren(...factList(facts));
      $('facts').parentElement.hidden = facts.length === 0 && !entry.note;
      $('note').textContent = entry.note ? t(entry.note) : '';
      $('game').setAttribute('aria-label', `${name}: ${t(line)}`);
    },

    status({ snap, stage }) {
      const { player: p } = snap;
      // 보스가 공격하는 장면에서만 HP를 보인다
      $('hp').hidden = snap.boss.actor.phase === 'idle' && p.hp === 1 && p.stun === 0;
      $('hp-fill').style.transform = `scaleX(${p.hp})`;
      $('hp-text').textContent = t('내 HP {0}%', Math.ceil(p.hp * 100));
      const { resource } = classDef;
      const swords = snap.swords.filter(Boolean).length;
      $('resource').textContent = resource.max > 0 ? `${tn(resource.name)} ${Math.floor(p.resource)}${swords ? t(' · 검 {0}자루', swords) : ''}` : '';
      const buffs = p.buffs.filter(Boolean).map((b) => [classDef.skills[b.key] ? tn(classDef.skills[b.key].name) : t('정화'), b.left]);
      if (p.iframe > 0) buffs.push([t('무적'), p.iframe]);
      if (p.reduction_left > 0) buffs.push([t('받는 피해 감소'), p.reduction_left]);
      if (p.barrier_left > 0) buffs.push([(p.shield > 0 ? t('보호막 {0}%', Math.round(p.shield * 100)) : t('노빌리티')), p.barrier_left]);
      if (p.stance_left > 0) buffs.push([t('경직 무시'), p.stance_left]);
      if (p.cleanse_left > 0) buffs.push([t('면역'), p.cleanse_left]);
      const text = buffs.map(([name, left]) => `${name}|${left >= 600 ? t('{0}초', Math.ceil(left / 60)) : seconds(left).replace(/\.\d+/, (d) => d.slice(0, 2))}`).join(',');
      if ($('buffs').dataset.now !== text) {
        $('buffs').dataset.now = text;
        $('buffs').replaceChildren(...text.split(',').filter(Boolean).map((b) => {
          const [name, left] = b.split('|');
          const el = element('span', '', name);
          el.append(element('b', '', left));
          return el;
        }));
      }
      const say = stage?.say ? t(stage.say) : '';
      $('say').textContent = say;
      $('say').className = stage?.kind ?? '';
      $('say').hidden = !say;
    },
  };
});
