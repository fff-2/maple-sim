// 보스 도감. 시뮬레이터에 패턴 하나만 쓰는 보스를 만들어 되풀이해 보여준다. 내용과 장면은 patterns-data.js에 있다.
import { $, element, factList, listGroup, openGuide, statList } from './guide.js';
import { motes } from '../draw/motes.js';
import { describe, GROUPS, newIn, PATTERNS, phasesOf, sec } from './patterns-data.js';

const hashOf = (entry) => entry.id;

openGuide((defs) => {
  const { bossDef: boss } = defs();
  const nameOf = (entry) => describe(entry, boss).name;
  $('list').append(...GROUPS.map((g) => listGroup(g, PATTERNS.filter((p) => p.group === g.id), nameOf, hashOf)));
  writeOverview(boss, nameOf);

  /** 이 항목이 나오는 페이즈 */
  function whenOf(entry) {
    const [from, to] = phasesOf(entry, boss);
    const last = boss.phase_thresholds.length;
    if (from === 0 && to === last) return '모든 페이즈';
    if (from === to) return `${from + 1}페이즈`;
    return to === last ? `${from + 1}페이즈부터` : `${from + 1}~${to + 1}페이즈`;
  }

  return {
    book: (hash) => ({ key: '', entries: PATTERNS, entry: PATTERNS.find((p) => p.id === hash) ?? null, job: 'basic' }),
    hashOf,
    nameOf,
    stagesOf: (entry, def) => entry.stages(def),
    plays: { dodge: '피했을 때', hit: '맞았을 때' },
    overview() {
      document.title = `${boss.name} - 보스 도감`;
      return motes(['#ffd9a0', '#ff5a3c']);
    },

    write(entry) {
      const { name, facts } = describe(entry, boss);
      document.title = `${name} - ${boss.name} 도감`;
      $('name').textContent = name;
      $('summary').textContent = entry.summary;
      $('detail').textContent = entry.detail;
      $('how').textContent = entry.how ?? '피하는 법';
      $('tip').textContent = entry.tip ?? '';
      $('tip').hidden = !entry.tip;
      $('note').textContent = entry.note ?? '';
      $('dodge').replaceChildren(...entry.dodge.map((line) => element('li', '', line)));
      $('facts').replaceChildren(...factList([['등장', whenOf(entry)], ...facts]));
      $('game').setAttribute('aria-label', `${name}: ${entry.summary}`);
    },

    status({ snap: { player: p, gimmick: g }, state, stage, renderer }) {
      const { entry } = state;
      const hp = p.respawn > 0 ? 0 : p.hp;
      $('hp-fill').style.transform = `scaleX(${hp})`;
      $('hp-text').textContent = `내 HP ${Math.ceil(hp * 100)}%`;
      const withSkulls = entry.status === 'skulls';
      const taken = Math.min(renderer.takenSouls, g.red); // 베이려고 빠져나간 해골
      const skulls = withSkulls ? `${g.green},${g.red},${taken}` : '';
      if ($('skulls').dataset.now !== skulls) {
        $('skulls').dataset.now = skulls;
        const icons = (kind, n) => `<svg class="${kind}"><use href="#skull"/></svg>`.repeat(n);
        $('skulls').innerHTML = withSkulls ? icons('green', g.green) + icons('away', taken) + icons('red', g.red - taken) : '';
      }
      $('candles').textContent = withSkulls ? `촛불 ${g.candles}/${g.candles_needed}` : '';
      $('candles').hidden = !withSkulls;
      $('scythe').hidden = entry.id !== 'scythe';
      $('scythe').textContent = `영혼베기 ${(g.scythe_left / 60).toFixed(1)}초`;

      const hit = state.play === 'hit';
      const say = (hit ? stage && entry.hit : stage?.say) ?? '';
      $('say').textContent = say;
      $('say').className = `${hit ? 'stun' : stage?.kind ?? ''} ${entry.sayAside ? 'aside' : ''}`;
      $('say').hidden = !say;
    },

    overlay(info) {
      drawLane(info);
      drawTarget(info);
    },
  };
});

/** [이름, 남은 HP의 범위] */
function phaseNames(boss) {
  const edges = [1, ...boss.phase_thresholds, 0].map((v) => Math.round(v * 100));
  return edges.slice(1).map((low, i) => [`${i + 1}페이즈`, `${edges[i]}~${low}%`]);
}

/** 첫 화면에서 수치가 들어가는 곳을 채운다. 나머지 글은 patterns.html에 있다. */
function writeOverview(boss, nameOf) {
  const { gimmick: g } = boss;
  $('boss-name').textContent = boss.name;
  $('boss-facts').replaceChildren(...statList([
    ['제한 시간', `${boss.time_limit_frames / 3600}분`],
    ['해골', `${g.skulls}개`],
    ['영혼베기', `${sec(g.scythe[0].frames)}마다`],
  ]));
  // 전투 화면과 같은 해골과 촛불로 네 순간을 보여 준다
  const need = Math.ceil(g.skulls * g.candle_fraction);
  const icons = (id, kind, n) => `<svg class="${kind}"><use href="#${id}"/></svg>`.repeat(n);
  const skulls = (green, red, lost) => `<span>${icons('skull', 'green', green)}${icons('skull-red', 'red', red)}${icons('skull', 'lost', lost)}</span>`;
  const candles = (lit) => `<span class="candles">${icons('flame', 'lit', lit)}${icons('flame', 'unlit', need - lit)}</span>`;
  const states = {
    hit: skulls(g.skulls - 1, 1, 0) + candles(1),
    lit: skulls(g.skulls - need, need, 0) + candles(need),
    clean: skulls(g.skulls, 0, 0),
    cut: skulls(g.skulls - need, 0, need),
  };
  for (const el of document.querySelectorAll('.flow .state')) el.innerHTML = states[el.dataset.state];
  $('new-patterns').replaceChildren(...phaseNames(boss).map(([name, range], i) => {
    const box = element('div');
    const { added, gone } = newIn(i, boss);
    const list = element('ul');
    list.append(...added.map((entry) => {
      const item = element('li');
      const button = element('button', 'link', nameOf(entry));
      button.dataset.hash = entry.id;
      item.append(button);
      return item;
    }));
    box.append(element('b', '', name), element('small', '', `HP ${range}`), list);
    if (gone.length) box.append(element('p', 'muted', `이 페이즈부터 안 씀: ${gone.map(nameOf).join(', ')}`));
    return box;
  }));
}

/** 장면 위에 화면 좌표로 덧그린다. */
function onScreen({ ctx }, paint) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  paint(ctx);
  ctx.restore();
}

/** 피하는 모습에서 가려는 자리를 바닥에 표시한다. */
function drawTarget({ renderer, player, state, end }) {
  if (state.play !== 'dodge' || player.target === null || state.t < 0 || state.t > end) return;
  const { k, ox, oy, cam } = renderer;
  const x = ox + (player.target - cam.x) * k;
  const y = oy + 690 * k;
  onScreen(renderer, (ctx) => {
    ctx.strokeStyle = ctx.fillStyle = '#8dff9a';
    ctx.lineWidth = 4 * k;
    ctx.beginPath();
    ctx.ellipse(x, y + 4 * k, 44 * k, 11 * k, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = `700 ${Math.max(12, 24 * k)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('이동', x, y + 20 * k);
  });
}

/** 예고 상자보다 멀리 움직이는 돌진은 닿는 끝까지 화살표로 보여준다. */
function drawLane({ renderer, state, scene }) {
  const m = state.snap.minions.find(Boolean);
  if (!state.entry.lane || m?.actor.phase !== 'telegraph') return;
  const pat = scene.boss.minions[m.kind].patterns[m.actor.pattern];
  const { k, ox, oy, cam } = renderer;
  const dir = m.actor.facing;
  const at = (d) => ox + (m.actor.x + dir * d - cam.x) * k;
  const end = (pat.move_speed * pat.active) / 60 + 90;
  const y = oy + 655 * k;
  onScreen(renderer, (ctx) => {
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = ctx.fillStyle = '#ffb340';
    ctx.lineWidth = 6 * k;
    ctx.setLineDash([18 * k, 12 * k]);
    ctx.beginPath();
    ctx.moveTo(at(90), y);
    ctx.lineTo(at(end - 34), y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(at(end), y);
    ctx.lineTo(at(end - 34), y - 20 * k);
    ctx.lineTo(at(end - 34), y + 20 * k);
    ctx.fill();
  });
}
