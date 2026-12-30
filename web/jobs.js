// 직업 도감. 스킬 하나만 쓰는 장면을 시뮬레이터로 되풀이해 보여준다.
// 장면과 소개 글은 jobs-data.js, 스킬 설명은 skill-text.js, 수치는 skill-facts.js에 있다.
import { iconOf, layoutFor } from './classes.js';
import { $, element, factList, listGroup, openGuide, statList } from './guide.js';
import { keyLabel } from './input.js';
import { JOBS } from './jobs-data.js';
import { motes } from './motes.js';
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
  const nameOf = (entry) => entry.name ?? skillOf(entry).name;
  const hashOf = (entry) => `${job.id}/${entry.id}`;

  $('jobs').append(...JOBS.map((j) => {
    const button = element('button', '', defs(j.id).classDef.name);
    button.dataset.job = j.id;
    button.addEventListener('click', () => { location.hash = j.id; });
    return button;
  }));
  $('jump').addEventListener('change', () => { location.hash = $('jump').value; });

  /** 스킬 그림과 이름이 있는 단추 */
  function skillButton(entry, tile) {
    const button = element('button');
    button.dataset.hash = hashOf(entry);
    const icon = element('span');
    icon.innerHTML = iconOf(entry.skill ?? entry.id);
    button.append(tile ? icon : icon.firstChild, nameOf(entry));
    return button;
  }

  function changeJob(next) {
    job = next;
    ({ classDef } = defs(job.id));
    const of = (group) => job.entries.filter((e) => e.group === group.id);
    for (const button of $('jobs').children) button.setAttribute('aria-pressed', button.dataset.job === job.id);
    $('intro').dataset.hash = job.id;
    $('list').replaceChildren(...job.groups.map((g) => listGroup(g, of(g), nameOf, hashOf)));
    const option = (value, text) => Object.assign(element('option', '', text), { value });
    $('jump').replaceChildren(option(job.id, '소개'), ...job.groups.map((g) => {
      const box = element('optgroup');
      box.label = g.name;
      box.append(...of(g).map((e) => option(hashOf(e), nameOf(e))));
      return box;
    }));

    $('job-name').textContent = classDef.name;
    $('job-title').textContent = job.title;
    $('job-intro').textContent = job.intro;
    const { resource, action_slots: slots } = classDef;
    const guard = classDef.skills.find((s) => s.id === slots.guard);
    $('job-facts').replaceChildren(...statList([
      ['스킬', `${job.entries.filter((e) => e.skill).length}개`],
      ...(resource.max > 0 ? [[resource.name, `최대 ${resource.max}`]] : []),
      [`무적기 (${guard.name})`, `${cooldownOf(guard)}마다`],
    ]));
    $('traits').replaceChildren(...job.traits.map((trait) => {
      const box = element('div');
      const icons = element('div', 'icons');
      icons.append(...trait.skills.map((id) => skillButton(job.entries.find((e) => e.id === id), false)));
      box.append(element('b', '', trait.name), element('p', '', trait.text), icons);
      return box;
    }));
    $('skill-groups').replaceChildren(...job.groups.map((g) => {
      const box = element('div');
      const tiles = element('div', 'tiles');
      tiles.append(...of(g).map((e) => skillButton(e, true)));
      box.append(element('h4', '', g.name), tiles);
      return box;
    }));
  }

  /** 직접 누르는 스킬이면 처음 정해진 키 */
  function keyOf(entry) {
    const { bindings } = layoutFor(classDef);
    const code = bindings.find((b) => b.type === 'skill' && b.id === entry.skill)?.code;
    return code ? [['기본 키', keyLabel(code)]] : [];
  }

  return {
    book(hash) {
      const [id, skill] = hash.split('/');
      const next = JOBS.find((j) => j.id === id) ?? JOBS[0];
      if (next !== job) changeJob(next);
      const entry = job.entries.find((e) => e.id === skill) ?? null;
      $('jump').value = entry ? hashOf(entry) : job.id;
      return { key: job.id, entries: job.entries, entry, job: job.id };
    },
    hashOf,
    nameOf,
    stagesOf: (entry) => entry.stages(classDef),
    near: (entry) => !entry.wide,
    plays: {},
    overview() {
      document.title = `${classDef.name} - 직업 도감`;
      const [src, label, draw] = ART[job.id];
      if ($('picture').getAttribute('src') !== src) $('picture').src = src;
      $('picture').alt = label;
      return draw;
    },

    write(entry) {
      const name = nameOf(entry);
      const def = skillOf(entry);
      const { line, more } = def ? textOf(job.id, entry.skill) : entry;
      const cooldown = def ? cooldownOf(def) : '';
      document.title = `${name} - ${classDef.name}`;
      $('name').textContent = name;
      $('summary').textContent = line;
      $('detail').textContent = more;
      $('dodge').replaceChildren(...entry.how.map((text) => element('li', '', text)));
      const facts = def ? [...keyOf(entry), ...(cooldown ? [['쿨타임', cooldown]] : []), ...factsOf(def, classDef)] : entry.facts?.(classDef) ?? [];
      $('facts').replaceChildren(...factList(facts));
      $('facts').parentElement.hidden = facts.length === 0 && !entry.note;
      $('note').textContent = entry.note ?? '';
      $('game').setAttribute('aria-label', `${name}: ${line}`);
    },

    status({ snap, stage }) {
      const { player: p } = snap;
      // 보스가 공격하는 장면에서만 HP를 보인다
      $('hp').hidden = snap.boss.actor.phase === 'idle' && p.hp === 1 && p.stun === 0;
      $('hp-fill').style.transform = `scaleX(${p.hp})`;
      $('hp-text').textContent = `내 HP ${Math.ceil(p.hp * 100)}%`;
      const { resource } = classDef;
      const swords = snap.swords.filter(Boolean).length;
      $('resource').textContent = resource.max > 0 ? `${resource.name} ${Math.floor(p.resource)}${swords ? ` · 검 ${swords}자루` : ''}` : '';
      const buffs = p.buffs.filter(Boolean).map((b) => [classDef.skills[b.key]?.name ?? '정화', b.left]);
      if (p.iframe > 0) buffs.push(['무적', p.iframe]);
      if (p.reduction_left > 0) buffs.push(['받는 피해 감소', p.reduction_left]);
      if (p.barrier_left > 0) buffs.push([`보호막 ${Math.round(p.shield * 100)}%`, p.barrier_left]);
      if (p.stance_left > 0) buffs.push(['경직 무시', p.stance_left]);
      if (p.cleanse_left > 0) buffs.push(['면역', p.cleanse_left]);
      const text = buffs.map(([name, left]) => `${name}|${left >= 600 ? Math.ceil(left / 60) + '초' : seconds(left).replace(/\.\d+/, (d) => d.slice(0, 2))}`).join(',');
      if ($('buffs').dataset.now !== text) {
        $('buffs').dataset.now = text;
        $('buffs').replaceChildren(...text.split(',').filter(Boolean).map((b) => {
          const [name, left] = b.split('|');
          const el = element('span', '', name);
          el.append(element('b', '', left));
          return el;
        }));
      }
      const say = stage?.say ?? '';
      $('say').textContent = say;
      $('say').className = stage?.kind ?? '';
      $('say').hidden = !say;
    },
  };
});
