// 월드 렌더러: 스냅샷을 읽어 그리기만 한다. 판정은 모두 sim_core에 있다.
// 이미지는 쓰지 않고, 모든 그림을 캔버스 도형으로 직접 만든다.
import { clamp, easeOut, FLOOR, hash, makeCanvas, mix, rad, smooth, sy, TAU, VIEW_H } from './draw-kit.js';
import { drawAir, LAYERS, paintVignette } from './draw-stage.js';
import { cloak, drawReaper, drawReturn, drawSplitSkulls, drawVeil, greatScythe, hood, reaperTime, rising, shroud } from './draw-reaper.js';

/** 보이는 폭의 기본값. 캔버스의 비율이 다르면 높이는 그대로 두고 폭만 바꾼다. */
const VIEW_W = 1366;
/** 이보다 좁으면 공격과 실이 화면 밖에서 온다 */
const MIN_VIEW_W = 900;
/** 손가락으로 쓰는 기기는 화소가 촘촘해 그대로 그리면 느리다 */
const TOUCH_PIXEL_RATIO = 2;
const FONT = `Pretendard, "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif`;

const WAVES = {
  green: { edge: '#5dffa0', fill: '#1f9c5c', bone: '#c9ffdc', dark: '#1d6b47' },
  purple: { edge: '#d08bff', fill: '#7a35c4', bone: '#ecd6ff', dark: '#4b2382' },
};
const WARN = '#ffb340';
const HIT = '#ff4b3a';
const BIND = '#4f8dff'; // 맞으면 묶이는 푸른 영혼
const ETHER = '#9fdcff';

// 보스 자세: 손 위치(hx, hy), 낫 자루 각도(a), 몸 기울기(lean). 오른쪽을 볼 때 기준.
const REST = { hx: 40, hy: -104, a: -80, lean: 0 };
const POSES = {
  forward_slash: [{ hx: -34, hy: -132, a: -165, lean: -9 }, { hx: 68, hy: -88, a: 12, lean: 13 }],
  downward_slash: [{ hx: 4, hy: -186, a: -140, lean: -13 }, { hx: 74, hy: -62, a: 34, lean: 18 }],
  bind_volley: [{ hx: 44, hy: -150, a: -100, lean: -5 }, { hx: 62, hy: -138, a: -55, lean: 7 }],
  bind_swing: [{ hx: -44, hy: -108, a: -190, lean: -12 }, { hx: 74, hy: -96, a: 4, lean: 14 }],
  wave: [{ hx: 26, hy: -178, a: -92, lean: -6 }, { hx: 44, hy: -66, a: -84, lean: 9 }],
  spinning_slash: [{ hx: -30, hy: -100, a: -200, lean: -8 }, { hx: 40, hy: -98, a: 160, lean: 0 }],
  cast: [{ hx: 30, hy: -182, a: -92, lean: -4 }, { hx: 34, hy: -188, a: -80, lean: -7 }],
};
const poseFor = (id) =>
  POSES[id] ?? (/wave/.test(id) ? POSES.wave : /summon|teleport/.test(id) ? POSES.cast : POSES.forward_slash);

/** 두 마디 팔의 팔꿈치 */
const elbow = (x0, y0, x1, y1) => [(x0 + x1) / 2 - (y1 - y0) * 0.16, (y0 + y1) / 2 + Math.abs(x1 - x0) * 0.16 + 5];

function makeGlow(r, g, b) {
  const c = makeCanvas(128, 128);
  const x = c.getContext('2d');
  const grad = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, `rgba(${r},${g},${b},1)`);
  grad.addColorStop(0.35, `rgba(${r},${g},${b},.45)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = grad;
  x.fillRect(0, 0, 128, 128);
  return c;
}

/** 위를 향한 에테르 검. */
function makeSword() {
  const c = makeCanvas(48, 192);
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 150);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.5, '#a8e2ff');
  g.addColorStop(1, '#3f86e8');
  x.fillStyle = g;
  x.beginPath();
  x.moveTo(24, 0);
  x.lineTo(35, 34);
  x.lineTo(31, 142);
  x.lineTo(17, 142);
  x.lineTo(13, 34);
  x.fill();
  x.fillStyle = 'rgba(255,255,255,.75)';
  x.fillRect(23, 22, 2, 116);
  x.fillStyle = '#dff4ff';
  x.beginPath();
  x.moveTo(3, 136);
  x.lineTo(24, 146);
  x.lineTo(45, 136);
  x.lineTo(24, 160);
  x.fill();
  x.fillStyle = '#5b7fc0';
  x.fillRect(21, 154, 6, 28);
  x.fillStyle = '#dff4ff';
  x.beginPath();
  x.arc(24, 185, 5, 0, TAU);
  x.fill();
  return c;
}

/** 뼈 기둥. 위쪽 끝을 기준으로 필요한 높이만큼 잘라 쓴다. */
function makeBonePillar({ edge, bone, dark }) {
  const W = 112;
  const H = 1000;
  const c = makeCanvas(W, H);
  const x = c.getContext('2d');
  const m = W / 2;
  const g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0.15, dark);
  g.addColorStop(0.5, bone);
  g.addColorStop(0.85, dark);
  x.strokeStyle = edge;
  x.lineWidth = 3;
  x.lineJoin = 'round';
  for (let y = 108, i = 0; y < H; y += 46, i++) {
    x.fillStyle = dark;
    x.fillRect(m - 9, y - 8, 18, 20);
    const s = Math.min(1, 0.6 + i * 0.05);
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(m - 20 * s, y);
    x.quadraticCurveTo(m - 40 * s, y - 2, m - 52 * s, y - 30);
    x.quadraticCurveTo(m - 40 * s, y + 24, m - 18 * s, y + 32);
    x.lineTo(m + 18 * s, y + 32);
    x.quadraticCurveTo(m + 40 * s, y + 24, m + 52 * s, y - 30);
    x.quadraticCurveTo(m + 40 * s, y - 2, m + 20 * s, y);
    x.closePath();
    x.fill();
    x.stroke();
  }
  x.fillStyle = g;
  x.beginPath();
  x.moveTo(m, 2);
  x.quadraticCurveTo(m + 10, 62, m + 23, 112);
  x.lineTo(m - 23, 112);
  x.quadraticCurveTo(m - 12, 62, m, 2);
  x.fill();
  x.stroke();
  return c;
}

/** 구름 한 덩이: 위는 밝고 아래와 가장자리는 어둡다. */
function makePuff(light, body) {
  const c = makeCanvas(128, 128);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(54, 40, 4, 64, 64, 62);
  g.addColorStop(0, `rgba(${light},.6)`);
  g.addColorStop(0.55, `rgba(${body},.55)`);
  g.addColorStop(0.85, `rgba(${body},.2)`);
  g.addColorStop(1, `rgba(${body},0)`);
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return c;
}

function makeHatch(ctx, color) {
  const c = makeCanvas(18, 18);
  const x = c.getContext('2d');
  x.strokeStyle = color;
  x.lineWidth = 3;
  x.beginPath();
  for (const o of [-18, 0, 18]) {
    x.moveTo(o - 2, 20);
    x.lineTo(o + 20, -2);
  }
  x.stroke();
  return ctx.createPattern(c, 'repeat');
}

/** 직업별 옷차림. 없는 직업은 기본 캐릭터의 모습을 쓴다. */
const LOOKS = {
  basic: { coat: ['#c98d4e', '#8a5528', '#4d2d14'], arm: '#d9a566', back: '#8f6233', leg: '#5a6b52', hair: '#6b432a', hairLine: '#3a2214', scarf: '#e8c27a', long: false },
  adele: { coat: ['#5d83d6', '#2c3f80', '#1a2450'], arm: '#7fa3ec', back: '#5f82cc', leg: '#4a5da8', hair: '#eef6ff', hairLine: '#5c78ad', long: true },
};
/** 평소에 드는 낫의 크기. 영혼베기 때는 같은 낫이 커진다 */
const SCYTHE_SCALE = 0.55;
/** 한꺼번에 튀는 타격 불꽃의 수와, 같은 스킬의 불꽃 사이 간격(프레임) */
const MAX_SPARKS = 10;
const SPARK_GAP = 7;
/** 보스가 맞아서 번쩍이는 간격. 연타에도 늘 켜져 있지 않게 한다 */
const FLINCH_GAP = 16;
/** 이보다 긴 경직은 밀려난 것이 아니라 묶인 것으로 그린다 (프레임) */
const TIED_FRAMES = 60;
/** 손이 화면 안으로 내려오고 물러나는 데 걸리는 프레임 */
const HAND_IN = 22;
const HAND_OUT = 34;
/** 물러난 손이 올라가 있는 거리 */
const HAND_HIDE = 260;
/** 손끝이 실의 시작점보다 얼마나 아래에 있는지 */
const FINGER_DROP = 74;

export class Renderer {
  constructor(canvas, { classDef, bossDef, sources } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cls = classDef ?? { skills: [], body: { width: 40, height: 70 } };
    this.boss = bossDef ?? { patterns: [], minions: [], body: { width: 220, height: 200 } };
    this.sources = sources ?? [];
    this.look = LOOKS[this.cls.id] ?? LOOKS.basic;
    this.arenaW = this.boss.arena_width;
    this.viewW = VIEW_W;
    this.cam = { x: 0, y: 0 };
    // 데미지 종류 → 그 데미지를 내는 스킬 id (그림을 고르는 데 쓴다)
    this.srcSkill = this.sources.map(
      (name) =>
        this.cls.skills.find(
          (s) =>
            s.name === name ||
            s.effects?.some((e) => e.dmg?.label === name || e.empowered?.dmg?.label === name),
        )?.id ?? '',
    );
    this.glow = {
      ether: makeGlow(90, 180, 255),
      green: makeGlow(70, 255, 130),
      red: makeGlow(255, 50, 60),
      purple: makeGlow(180, 90, 255),
      gold: makeGlow(255, 214, 120),
      smoke: makeGlow(14, 6, 18),
    };
    this.swordImg = makeSword();
    this.bone = { green: makeBonePillar(WAVES.green), purple: makeBonePillar(WAVES.purple) };
    this.mistImg = makePuff('186,200,80', '104,126,30');
    this.hatch = {
      warn: makeHatch(this.ctx, 'rgba(255,179,64,.5)'),
      green: makeHatch(this.ctx, 'rgba(93,255,160,.5)'),
      purple: makeHatch(this.ctx, 'rgba(208,139,255,.55)'),
    };
    this.makeGradients();
    this.resetEffects();
    this.size = '';
  }

  makeGradients() {
    const lin = (x0, y0, x1, y1, ...stops) => {
      const g = this.ctx.createLinearGradient(x0, y0, x1, y1);
      stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
      return g;
    };
    this.grad = {
      hair: lin(20, -200, -90, 0, '#ff5a6c', '#c0162f', '#560a1e'),
      gown: lin(0, -120, 0, 4, '#5c2a5e', '#33143d', '#160820'),
      flesh: lin(-16, -190, 22, -150, '#c99a98', '#f0d6cd'),
      echo: lin(0, -110, 0, 0, '#5c6b2c', '#28331c', '#0c120b'),
      coat: lin(0, -46, 0, -8, ...this.look.coat),
    };
  }

  resetEffects() {
    this.fx = [];
    this.popups = [];
    this.sparks = []; // 타격 불꽃. 다른 효과를 밀어내지 않게 따로 센다
    this.flinchAt = -1e9;
    this.fading = [];
    this.lastZones = [];
    this.prev = null;
    this.swordTrail = [];
    this.lastBloom = null;
    this.reaperFrom = null; // 낫을 들고 떠오른 자리와 방향
    this.trail = []; // 플레이어가 지나온 자리
    this.hands = []; // 손마다 마지막으로 실을 내리던 모습
    this.tied = null; // 묶이기 시작한 때와 길이
    this.tookOffAt = this.landedAt = this.flashAt = this.upAt = -1e9;
  }

  /** 화면에 보이는 월드 구간 */
  get left() { return this.cam.x; }
  get right() { return this.cam.x + this.viewW; }

  /** 플레이어를 부드럽게 따라간다. 지난 프레임 수로만 계산해 배속과 무관하게 같은 화면이 나온다. */
  moveCamera(p, frames) {
    const x = clamp(p.x - this.viewW / 2, 0, Math.max(0, this.arenaW - this.viewW));
    const y = Math.max(0, p.y + 150 - FLOOR); // 위로 벗어날 때만 올라간다
    const t = frames === null || Math.abs(x - this.cam.x) > 600 ? 1 : 1 - 0.86 ** frames;
    this.cam.x = mix(this.cam.x, x, t);
    this.cam.y = mix(this.cam.y, y, t);
  }

  resize() {
    const c = this.canvas;
    const limit = matchMedia('(pointer: coarse)').matches ? TOUCH_PIXEL_RATIO : Infinity;
    const dpr = Math.min(window.devicePixelRatio || 1, limit);
    const w = Math.max(1, Math.round((c.clientWidth || VIEW_W) * dpr));
    const h = Math.max(1, Math.round((c.clientHeight || VIEW_H) * dpr));
    const key = `${w}x${h}`;
    if (key === this.size) return;
    this.size = key;
    c.width = w;
    c.height = h;
    const fit = (w / h) * VIEW_H;
    // 반올림 때문에 1~2px 다른 것은 기본 비율로 본다
    const viewW = Math.abs(fit - VIEW_W) < 4 ? VIEW_W : clamp(fit, MIN_VIEW_W, Math.max(MIN_VIEW_W, this.arenaW));
    // 멈춰 있을 때 화면을 돌려도 보던 곳이 가운데에 남게 한다
    this.cam.x = clamp(this.cam.x + (this.viewW - viewW) / 2, 0, Math.max(0, this.arenaW - viewW));
    this.viewW = viewW;
    this.k = Math.min(w / viewW, h / VIEW_H);
    this.ox = (w - viewW * this.k) / 2;
    this.oy = (h - VIEW_H * this.k) / 2;
    this.layers = LAYERS.map(({ paint, speed, vertical }) => {
      const width = viewW + Math.max(0, this.arenaW - viewW) * speed;
      const img = makeCanvas(width * this.k, VIEW_H * this.k);
      const b = img.getContext('2d');
      b.scale(this.k, this.k);
      paint(b, width);
      return { img, speed, vertical };
    });
    this.vignette = makeCanvas(viewW * this.k, VIEW_H * this.k);
    const v = this.vignette.getContext('2d');
    v.scale(this.k, this.k);
    paintVignette(v, viewW);
  }

  draw(snap, { debug = false, boxes = null, events = null } = {}) {
    this.resize();
    const { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#030605';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!snap?.player || !snap.boss) return;

    this.f = snap.frame ?? 0;
    this.reaper = reaperTime(snap, this.boss.gimmick);
    this.ingest(snap, events ?? []);
    ctx.save();
    const ox = Math.round(this.ox);
    const oy = Math.round(this.oy);
    ctx.beginPath();
    ctx.rect(ox, oy, Math.ceil(this.viewW * this.k), Math.ceil(VIEW_H * this.k));
    ctx.clip();
    // 정수 픽셀로만 움직여 배경이 흐려지거나 떨리지 않게 한다
    const shift = (v) => Math.round(v * this.k);
    for (const l of this.layers) {
      ctx.drawImage(l.img, ox - shift(this.cam.x * l.speed), oy + shift(this.cam.y * l.vertical));
    }
    ctx.drawImage(this.vignette, ox, oy);
    ctx.setTransform(this.k, 0, 0, this.k, ox - shift(this.cam.x), oy + shift(this.cam.y));

    const gim = snap.gimmick ?? {};
    drawVeil(this, this.reaper);
    drawAir(this);
    this.drawHands(gim);
    drawReaper(this, this.reaper, this.reaperFrom ?? snap.boss.actor); // 피해야 할 것을 하나도 가리지 않게 먼저 그린다
    if (gim.altar) this.drawAltar(gim.altar);
    this.drawFields(snap);
    for (const m of snap.minions ?? []) if (m) this.drawMinion(m);
    this.drawBoss(snap.boss);
    this.drawEffects('back');
    this.drawEffects('skill');
    this.drawSparks();
    this.drawAct(snap.player);
    this.drawSwords(snap);
    for (const m of snap.mists ?? []) if (m) this.drawMist(m);
    this.drawZones(snap);
    this.drawPlayer(snap.player);
    this.drawThreads(gim);
    for (const p of snap.projectiles ?? []) if (p) this.drawProjectile(p);
    this.drawEffects('top');
    this.drawPopups();
    this.drawEdgeArrows(snap);
    if (debug) this.drawDebug(snap, boxes);
    ctx.restore();
  }

  // ── 스냅샷 차이와 이벤트 → 짧은 효과 ──

  ingest(snap, events) {
    const prev = this.prev;
    if (prev && snap.frame === prev.frame) return; // 같은 프레임을 다시 그리는 경우
    if (prev && snap.frame < prev.frame) this.resetEffects();
    const p = snap.player;
    const bx = snap.boss.actor.x;
    const gim = snap.gimmick ?? {};
    this.bossMaxHp = snap.boss_max_hp || 1;
    this.moveCamera(p, this.prev ? snap.frame - prev.frame : null);

    if (this.prev) {
      this.trackPlayer(p, prev.player);
      const top = this.boss.body.height;
      snap.damage_by_source?.forEach((v, i) => {
        const d = v - (prev.damage[i] ?? 0);
        if (d <= 1e-6) return;
        this.addDamage(`s${i}`, d, bx, top, '#fff0b8');
        this.addSpark(`s${i}`, bx, 105, p, d);
        if (this.f - this.flinchAt >= FLINCH_GAP) this.flinchAt = this.f;
      });
      snap.minions?.forEach((m, i) => {
        const old = prev.minions[i];
        if (m && old && old.kind === m.kind && old.hp - m.hp > 1e-6) {
          const h = this.boss.minions[m.kind]?.body.height ?? 100;
          this.addDamage(`m${i}`, old.hp - m.hp, m.actor.x, h, '#d6e8a0');
          this.addSpark(`m${i}`, m.actor.x, h * 0.5, p, old.hp - m.hp);
        }
      });
    }

    let cut = null;
    for (const e of events) {
      switch (e?.type) {
        case 'auto_cast':
          this.addFx('auto', 16, { skill: this.cls.skills[e.skill]?.id, x: p.x, y: p.y, dir: p.facing });
          break;
        case 'skill_started': {
          // 시전 동작 없이 나가는 스킬은 drawAct가 그리지 못한다
          const def = this.cls.skills[e.skill];
          if (def?.hitbox && p.act?.skill !== e.skill) {
            this.addFx('auto', 24, { skill: def.id, x: p.x, y: p.y, dir: p.facing });
          }
          break;
        }
        case 'player_hit':
          if (e.damage > 0) this.addPopup('hp', `-${Math.round(e.damage * 100)}%`, p.x, p.y + 80, '#ff7468', 24);
          this.addFx('burst', 18, { x: p.x, y: p.y + 36, glow: 'red', r: 80 });
          break;
        case 'skull_reddened':
          this.addFx('skull', 50, { x: p.x, y: p.y + 90 });
          break;
        case 'altar_cleared':
          this.addFx('ring', 40, { x: p.x, y: p.y + 20, glow: 'gold', r: 330 });
          this.addFx('pillar', 54, { x: p.x, glow: 'gold', color: '#ffe9a8', w: 74 });
          break;
        case 'altar_spawned':
          this.addFx('ring', 30, { x: e.x, y: 20, glow: 'green', r: 160 });
          this.addFx('pillar', 40, { x: e.x, glow: 'green', color: '#b8ffd0', w: 40 });
          break;
        case 'minion_summoned':
          this.addFx('sigil', 48, { x: bx, r: 150 });
          break;
        case 'boss_bound':
          this.addFx('ring', 30, { x: bx, y: 100, glow: 'ether', r: 260 });
          this.addFx('chains', 34, { x: bx, y: 100 });
          break;
        case 'scythe_cut':
          cut = e.lost;
          break;
      }
    }
    // 한 번에 여러 틱을 돌려 이벤트를 놓쳐도 타이머가 되감긴 것으로 알 수 있다.
    if (cut === null && this.prev && gim.scythe_left > prev.scythe) cut = Math.max(0, prev.red - gim.red);
    if (cut !== null) this.addFx('cut', 60, { lost: cut, x: p.x, y: p.y });

    // 떠오른 뒤에 보스가 돌아서거나 순간이동해도 베던 방향이 뒤집히지 않게 한다
    if (!rising(reaperTime(snap, this.boss.gimmick))) this.reaperFrom = null;
    else this.reaperFrom ??= { x: bx, facing: snap.boss.actor.facing };

    this.trackZones(snap);
    this.fx = this.fx.filter((e) => this.f - e.born < e.life);
    this.popups = this.popups.filter((e) => this.f - e.born < e.life);
    this.sparks = this.sparks.filter((e) => this.f - e.born < e.life);
    this.prev = {
      frame: snap.frame,
      player: p,
      damage: snap.damage_by_source ?? [],
      minions: snap.minions ?? [],
      scythe: gim.scythe_left ?? 0,
      red: gim.red ?? 0,
    };
  }

  /** 이륙, 착지, 플래시 점프, 윗점프가 일어난 순간을 찾는다. */
  trackPlayer(p, old) {
    this.trail.push({ x: p.x, y: p.y });
    if (this.trail.length > 12) this.trail.shift();
    if (p.stun === 0 || p.respawn > 0) this.tied = null;
    else if (p.stun > old.stun || p.sealed > old.sealed) {
      // 속박에 걸린 채 실에 맞으면 경직은 늘지 않고 `sealed`만 켜진다
      this.tied = p.sealed || p.stun > TIED_FRAMES ? { from: this.f, sealed: p.sealed } : null;
    }
    if (p.respawn > 0) return;
    if (old.grounded && !p.grounded && p.stun === 0) {
      this.tookOffAt = this.f;
      this.addFx('dust', 18, { x: p.x, y: 0, dir: -Math.sign(p.vx), spread: 26 });
    }
    if (!old.grounded && p.grounded) {
      this.landedAt = this.f;
      this.addFx('dust', 20, { x: p.x, y: 0, dir: 0, spread: 40 });
    }
    // 착지하면서 표시가 풀리는 것과 구분하려고 켜지는 순간만 본다
    if (p.air_jump_used > old.air_jump_used) {
      this.flashAt = this.f;
      this.addFx(this.look.long ? 'flash' : 'dust', 22, { x: old.x, y: old.y + 36, dir: Math.sign(p.vx) || p.facing });
    }
    if (p.up_jump_used > old.up_jump_used) {
      this.upAt = this.f;
      this.addFx('up', 26, { x: old.x, y: old.y });
    }
  }

  addFx(type, life, data) {
    if (this.fx.length < 40) this.fx.push({ type, life, born: this.f, ...data });
  }

  /** 맞은 자리의 불꽃. 때린 쪽의 몸 가장자리에서 튄다. */
  addSpark(key, x, y, p, damage) {
    if (this.sparks.length >= MAX_SPARKS || this.sparks.some((q) => q.key === key && this.f - q.born < SPARK_GAP)) return;
    const n = this.f * 7 + key.charCodeAt(1);
    const dir = p.x < x ? -1 : 1;
    this.sparks.push({
      key, dir, n, born: this.f, life: 15,
      x: x + dir * Math.min(46, Math.abs(p.x - x)) + (hash(n) - 0.5) * 30,
      y: y + (hash(n + 1) - 0.5) * 60,
      size: clamp(0.7 + Math.log2(1 + damage) * 0.09, 0.7, 1.3),
    });
  }

  /** 연타는 한 숫자에 합쳐서 화면이 숫자로 덮이지 않게 한다. */
  addDamage(key, amount, x, y, color) {
    const old = this.popups.find((q) => q.key === key && this.f - q.first < 24);
    if (old) {
      old.amount += amount;
      old.born = this.f;
      old.text = old.amount.toFixed(1);
      return;
    }
    this.addPopup(key, amount.toFixed(1), x, y, color, 0, amount);
  }

  addPopup(key, text, x, y, color, size = 22, amount = 0) {
    let lane = 0;
    while (lane < 10 && this.popups.some((q) => q.lane === lane && Math.abs(q.x - x) < 260)) lane++;
    if (lane >= 10) return;
    this.popups.push({ key, text, x, y, color, size, amount, lane, born: this.f, first: this.f, life: 42 });
  }

  /** 판정이 끝난 공격 범위를 몇 프레임 동안 옅게 남긴다. */
  trackZones(snap) {
    const now = [];
    this.eachZone(snap, (z, style) => {
      if (z.frames_to_hit === 0 && !style.touch) now.push({ z, style });
    });
    for (const old of this.lastZones) {
      const still = now.some((n) => Math.abs(n.z.x_min - old.z.x_min) < 60 && n.style.key === old.style.key);
      if (!still) this.fading.push({ ...old, born: this.f });
    }
    this.lastZones = now;
    this.fading = this.fading.filter((e) => this.f - e.born < 12);
  }

  // ── 그리기 도우미 ──

  drawGlow(name, x, y, r, alpha) {
    const { ctx } = this;
    ctx.globalAlpha = clamp(alpha);
    ctx.drawImage(this.glow[name], x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }

  /** (x, y)는 검의 가운데. angle 0이면 위를 향한다. */
  drawSword(x, y, angle, len, alpha = 1) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.globalAlpha = clamp(alpha);
    ctx.drawImage(this.swordImg, -len / 8, -len / 2, len / 4, len);
    ctx.restore();
  }

  ellipse(x, y, rx, ry, color, width, alpha = 1) {
    const { ctx } = this;
    ctx.globalAlpha = clamp(alpha);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), 0, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** 초승달 모양의 베기 자국: 양 끝은 뾰족하고 가운데 두께가 thick. */
  crescent(cx, cy, r, a0, a1, thick, color, alpha) {
    const { ctx } = this;
    const n = 32;
    ctx.globalAlpha = clamp(alpha);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1, a1 < a0);
    for (let i = n; i >= 0; i--) {
      const q = mix(a0, a1, i / n);
      const d = r - thick * Math.sin((i / n) * Math.PI);
      ctx.lineTo(cx + Math.cos(q) * d, cy + Math.sin(q) * d);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  text(str, x, y, size, color, align = 'center', weight = 700) {
    const { ctx } = this;
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, size / 6);
    ctx.strokeStyle = 'rgba(8,6,12,.85)';
    ctx.strokeText(str, x, y);
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  bar(x, y, w, h, ratio, color) {
    const { ctx } = this;
    ctx.fillStyle = 'rgba(4,8,8,.8)';
    ctx.fillRect(x - w / 2 - 2, y - 2, w + 4, h + 4);
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, y, w * clamp(ratio), h);
  }

  // ── 배경에 속한 것 ──

  /** 천장의 손. 실을 내릴 때만 내려왔다가 물러난다. */
  drawHands(gim) {
    const def = this.boss.gimmick?.threads;
    if (!def?.hands) return;
    const { f } = this;
    const all = (gim.threads ?? []).filter((t) => t && t.delay <= def.telegraph);
    def.hands.forEach((x, i) => {
      const gap = (t) => Math.abs((t.x_top + t.x_bottom) / 2 - x);
      const mine = all.filter((t) => gap(t) < 170 && def.hands.every((o) => Math.abs((t.x_top + t.x_bottom) / 2 - o) >= gap(t)));
      if (mine.length) {
        const delay = Math.min(...mine.map((t) => t.delay));
        const age = def.telegraph - delay;
        this.hands[i] = {
          last: f,
          show: delay > 0 ? easeOut(clamp(age / HAND_IN)) : 1,
          power: delay > 0 ? clamp(age / def.telegraph) : 1,
          tips: this.fingerTips(x, mine),
        };
      }
      const hand = this.hands[i];
      if (!hand) return;
      const out = (f - hand.last) / HAND_OUT;
      if (out >= 1 || x < this.left - 160 || x > this.right + 160) return;
      const show = hand.show * (1 - out * out);
      this.handFigure(x, hand.tips, show, hand.power * (1 - out));
    });
  }

  /** 손가락 다섯 개의 끝. 실이 나오는 손가락은 그 실 위에 끝을 맞춘다. */
  fingerTips(x, threads) {
    const tips = [-2, -1, 0, 1, 2].map((s) => ({ x: s * 44, y: FINGER_DROP - Math.abs(s) * 13, thread: false }));
    let from = 0;
    const sorted = threads
      .map((t) => mix(t.x_top, t.x_bottom, FINGER_DROP / t.top) - x)
      .sort((a, b) => a - b);
    sorted.forEach((tx, n) => {
      const last = tips.length - (sorted.length - n);
      let best = Math.min(from, last);
      for (let k = best; k <= last; k++) if (Math.abs(tips[k].x - tx) < Math.abs(tips[best].x - tx)) best = k;
      tips[best] = { x: tx, y: FINGER_DROP, thread: true };
      from = best + 1;
    });
    return tips;
  }

  handFigure(x, tips, show, power) {
    const { ctx, f } = this;
    const top = sy(this.boss.gimmick.threads.top ?? 600);
    this.drawGlow('green', x, top + 20, 150, 0.35 * show + 0.2 * power);
    ctx.save();
    ctx.translate(x, top - (1 - show) * HAND_HIDE);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 손목과 손등
    ctx.fillStyle = '#17150d';
    ctx.strokeStyle = '#6f7d2a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-44, -190);
    ctx.bezierCurveTo(-34, -130, -46, -110, -66, -72);
    ctx.quadraticCurveTo(-74, -40, -52, -30);
    ctx.quadraticCurveTo(0, -12, 52, -30);
    ctx.quadraticCurveTo(74, -40, 66, -72);
    ctx.bezierCurveTo(46, -110, 34, -130, 44, -190);
    ctx.fill();
    ctx.stroke();
    // 손가락: 마디에서 한 번 꺾이고 끝은 긴 손톱
    tips.forEach((tip, k) => {
      const s = k - 2;
      const bx = s * 25;
      const jx = mix(bx, tip.x, 0.62) + s * 9;
      const jy = -4 + Math.abs(s) * -3 + Math.sin(f * 0.05 + k) * 1.5;
      const ny = tip.y - 34;
      const nx = mix(jx, tip.x, 0.7);
      for (const [color, w] of [['#6f7d2a', 25], ['#1c190f', 20]]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(bx, -48);
        ctx.lineTo(jx, jy);
        ctx.lineTo(nx, ny);
        ctx.stroke();
      }
      ctx.fillStyle = tip.thread && power > 0.02 ? '#e6ff5a' : '#8d9a34';
      ctx.beginPath();
      ctx.moveTo(nx - 9, ny - 2);
      ctx.quadraticCurveTo(mix(nx, tip.x, 0.4) - 8, ny + 20, tip.x, tip.y);
      ctx.quadraticCurveTo(mix(nx, tip.x, 0.4) + 9, ny + 18, nx + 9, ny - 2);
      ctx.fill();
    });
    // 감긴 붉은 실
    ctx.strokeStyle = '#e02a22';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const [x0, y0, cx, cy, x1, y1] of [
      [-52, -118, 0, -84, 56, -108], [-62, -80, 4, -42, 66, -76], [-66, -56, -8, -70, 62, -40],
      [-58, -28, 6, 6, 60, -30], [-70, 0, -20, -34, 28, 6], [-26, 8, 26, -26, 72, 0],
    ]) {
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
    }
    ctx.stroke();
    ctx.restore();
    for (const tip of tips) {
      if (tip.thread) this.drawGlow('green', x + tip.x, top + tip.y - (1 - show) * HAND_HIDE, 22, 0.7 * power);
    }
  }

  drawAltar(a) {
    const def = this.boss.gimmick?.altar ?? {};
    const { ctx, f } = this;
    const progress = a.taps / (def.taps || 1);
    const r = def.radius ?? 80;
    const y = FLOOR;
    this.drawGlow('gold', a.x, y - 60, 120, 0.4 + 0.1 * Math.sin(f * 0.1));
    ctx.setLineDash([10, 8]);
    this.ellipse(a.x, y + 6, r, 10, '#ffe08a', 2.5, 0.9);
    ctx.setLineDash([]);
    ctx.fillStyle = '#3d4a44';
    ctx.strokeStyle = '#a4b8a6';
    ctx.lineWidth = 2;
    for (const [hw, y0, y1] of [[42, 0, 12], [28, 12, 44], [38, 44, 56]]) {
      ctx.fillRect(a.x - hw, y - y1, hw * 2, y1 - y0);
      ctx.strokeRect(a.x - hw, y - y1, hw * 2, y1 - y0);
    }
    ctx.fillStyle = '#ffe9a6';
    ctx.beginPath();
    ctx.arc(a.x, y - 28, 6 + progress * 4, 0, TAU);
    ctx.fill();
    for (let i = -1; i <= 1; i++) {
      const h = 26 + 8 * Math.sin(f * 0.22 + i * 2) + progress * 24;
      const x = a.x + i * 16;
      ctx.fillStyle = i ? '#7dffb0' : '#fff3c4';
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.moveTo(x - 7, y - 56);
      ctx.quadraticCurveTo(x - 9, y - 56 - h * 0.5, x + Math.sin(f * 0.15 + i) * 3, y - 56 - h);
      ctx.quadraticCurveTo(x + 9, y - 56 - h * 0.5, x + 7, y - 56);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.bar(a.x, y - 132, 96, 9, progress, '#ffd75e');
    this.bar(a.x, y - 119, 96, 3, a.life / (def.lifetime || a.life || 1), '#7dffb0');
  }

  // ── 스킬 효과 ──

  drawFields(snap) {
    const { ctx, f } = this;
    const px = snap.player.x;
    const bx = snap.boss.actor.x;
    ctx.globalCompositeOperation = 'lighter';
    for (const [i, fd] of (snap.fields ?? []).entries()) {
      if (!fd) continue;
      const x = fd.anchor === 'player' ? px : fd.anchor === 'boss' ? bx : fd.x;
      const firing = fd.timer <= Math.max(fd.interval, 1);
      const pulse = firing ? 1 - fd.timer / Math.max(fd.interval, 1) : 0;
      const ready = clamp(1 - fd.timer / 60);
      switch (this.srcSkill[fd.src]) {
        case 'restore':
          this.ellipse(px, FLOOR + 2, 74, 11, ETHER, 3, 0.55);
          for (let k = 0; k < 4; k++) {
            const a = f * 0.03 + (k / 4) * TAU;
            this.drawSword(px + Math.cos(a) * 66, sy(48 + Math.sin(a) * 9), 0, 52, 0.3 + 0.15 * Math.sin(a));
          }
          break;
        case 'infinite':
          for (let k = 0; k < 10; k++) {
            const a = f * 0.05 + (k / 10) * TAU;
            const d = 150 + 26 * Math.sin(f * 0.07 + k * 2);
            this.drawSword(bx + Math.cos(a) * d, sy(110 + Math.sin(a) * d * 0.55), a - Math.PI / 2, 60, 0.42);
          }
          break;
        case 'storm':
          for (let k = 0; k < 12; k++) {
            const a = -f * 0.11 + (k / 12) * TAU;
            const d = fd.range * (0.55 + 0.45 * hash(k));
            const y = 30 + hash(k + 7) * 170;
            this.drawSword(x + Math.cos(a) * d, sy(y + Math.sin(a) * 18), Math.PI / 2 + 0.2, 72, 0.2 + 0.14 * Math.sin(a));
          }
          this.ellipse(x, sy(16), fd.range, 20, ETHER, 2, 0.22);
          break;
        case 'ruefe':
          for (let k = 0; k < 14; k++) {
            const a = f * 0.045 + (k / 14) * TAU;
            const d = fd.range * 0.42;
            this.drawSword(x + Math.cos(a) * d, sy(170 + Math.sin(a) * d * 0.5), a + Math.PI / 2, 84, 0.24);
          }
          this.ellipse(x, sy(170), fd.range * 0.42, fd.range * 0.21, ETHER, 2, 0.25 + pulse * 0.2);
          break;
        case 'ruin': {
          this.ellipse(x, FLOOR + 3, fd.range, 13, '#7fbcff', 2, 0.18 + ready * 0.25);
          const n = 9;
          for (let k = 0; k < n; k++) {
            const sx = x + ((k + 0.5) / n - 0.5) * fd.range * 1.9;
            const fall = firing ? clamp(pulse * 1.6 + hash(k + fd.count) * 0.4) : 0;
            this.drawSword(sx, sy(mix(330 + hash(k + i) * 60, 52, fall)), Math.PI, 118, (firing ? 0.42 : 0.16) * ready);
          }
          break;
        }
        case 'marker': {
          const y = sy(mix(46, 560, clamp(fd.timer / 54)));
          ctx.globalAlpha = 0.6;
          ctx.fillStyle = '#79c6ff';
          ctx.beginPath();
          ctx.moveTo(x, y + 44);
          ctx.lineTo(x + fd.range * 0.8, y - 12);
          ctx.lineTo(x, y - 62);
          ctx.lineTo(x - fd.range * 0.8, y - 12);
          ctx.fill();
          ctx.globalAlpha = 1;
          this.ellipse(x, FLOOR + 3, fd.range, 5, ETHER, 2, 0.5);
          break;
        }
        case 'maestro': {
          if (!firing) {
            // 필드 3개가 같은 검진을 공유하므로 가장 먼저 터질 것만 그린다
            if (snap.fields.some((o, j) => o && j !== i && o.src === fd.src && o.timer < fd.timer)) break;
            for (let k = 0; k < 13; k++) {
              const a = Math.PI + (k / 12) * Math.PI;
              this.drawSword(x + Math.cos(a) * 290, sy(70) + Math.sin(a) * 250, a + Math.PI / 2, 110, 0.12 + 0.2 * ready);
            }
            break;
          }
          for (let k = 0; k < 5; k++) {
            const n = k + fd.count * 5;
            const cx = x + (hash(n) - 0.5) * 760;
            const cy = sy(60 + hash(n + 1) * 260);
            const a = (hash(n + 2) - 0.5) * 1.6;
            const l = 190 + hash(n + 3) * 170;
            this.streak(cx - Math.cos(a) * l, cy - Math.sin(a) * l, cx + Math.cos(a) * l, cy + Math.sin(a) * l, 9, 0.38);
          }
          break;
        }
        case 'einheit': {
          const drop = firing ? 1 : easeOut(clamp(1 - fd.timer / 71));
          if (firing) {
            ctx.fillStyle = '#5fb0ff';
            ctx.globalAlpha = 0.2;
            ctx.fillRect(x - 130, 0, 260, FLOOR);
            ctx.globalAlpha = 0.26;
            ctx.fillRect(x - 52, 0, 104, FLOOR);
            this.ellipse(x, FLOOR, 200 + (fd.count % 6) * 40, 22, ETHER, 4, 0.4);
          }
          this.drawSword(x, mix(-240, FLOOR - 235, drop), Math.PI, 520, 0.32 + drop * 0.2);
          break;
        }
        case 'territory':
          for (let k = 0; k < 8; k++) {
            const sx = x + ((k + 0.5) / 8 - 0.5) * fd.range * 1.7;
            this.drawSword(sx, sy(44 + pulse * 26), Math.PI + (k - 3.5) * 0.06, 86, 0.32);
          }
          break;
        default:
          this.ellipse(x, FLOOR + 3, Math.max(fd.range, 40), 12, ETHER, 2, 0.25 + pulse * 0.3);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /** 양 끝이 뾰족한 빛줄기. */
  streak(x0, y0, x1, y1, w, alpha, color = '#bfe8ff') {
    const { ctx } = this;
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    const nx = (-(y1 - y0) / l) * w;
    const ny = ((x1 - x0) / l) * w;
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    ctx.globalAlpha = clamp(alpha);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(mx + nx, my + ny);
    ctx.lineTo(x1, y1);
    ctx.lineTo(mx - nx, my - ny);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /** 시전 중인 스킬. t는 판정 시작 기준 프레임 (음수면 선딜). */
  drawAct(p) {
    const def = p.act && this.cls.skills[p.act.skill];
    if (!def) return;
    const { phase, left } = p.act;
    const t =
      phase === 'startup' ? -left : phase === 'active' ? def.active - left : def.active + def.recovery - left;
    this.drawSkill(def.id, def.hitbox, t, def.active, p.x, p.y, p.facing);
  }

  drawSkill(id, box, t, active, x, y, dir) {
    const { ctx } = this;
    const a = clamp(1 - (t - active) / 10) * 0.6; // 판정이 끝나면 10프레임에 걸쳐 사라진다
    ctx.save();
    ctx.translate(x, sy(y + 36));
    ctx.scale(dir < 0 ? -1 : 1, 1);
    ctx.globalCompositeOperation = 'lighter';
    if (t < 0) {
      this.drawGlow('ether', 20, -14, 34 - Math.max(t, -12), 0.55);
    } else if (a > 0) {
      const g = easeOut(clamp((t + 1) / Math.max(3, Math.min(active, 8))));
      const front = box?.front ?? 0;
      switch (id) {
        case 'divide':
          this.slash(front, -0.16, -1.5, mix(-1.3, 1.3, g), 120, '#3f94ff', a);
          this.slash(front * 0.94, -0.16, -1.4, mix(-1.2, 1.2, g), 44, '#d8f2ff', a);
          this.slash(front, -0.16, mix(-1.4, -0.4, clamp(t / 9)), mix(-1.2, 1.2, g), 12, '#ffffff', a * 1.3);
          this.slash(front * 0.8, -0.03, 1.4, mix(1.2, -1.2, g), 60, '#6fbcff', a * 0.8);
          break;
        case 'attack': {
          // 어두운 꼬리, 금빛 띠, 얇은 흰 심. 꼬리가 늦게 따라온다
          const end = mix(-1.35, 1.35, g);
          const late = mix(-1.35, 1.1, clamp((t - 1) / 9));
          this.slash(front * 0.97, -0.1, late * 0.9 - 0.15, end, 96, '#a8541c', a * 0.75, 0.32);
          this.slash(front, -0.1, late, end, 50, '#ffc766', a * 1.2, 0.32);
          this.slash(front, -0.1, mix(late, end, 0.25), end, 15, '#fffaf0', a * 1.5, 0.32);
          this.streak(front * 0.45, -22, front * (0.75 + g * 0.35), -30, 5 * a, a, '#ffe9b8');
          break;
        }
        case 'tread':
          this.streak(0, -150, 0, 40, 18, a);
          this.ellipse(0, 34, front * g, 18 * g, ETHER, 5, a);
          break;
        case 'gathering':
          for (let k = 0; k < 10; k++) {
            const s = k % 2 ? 1 : -1;
            const d = front * (1 - g * 0.75) * (0.6 + hash(k) * 0.4);
            this.streak(s * (d + 90), -hash(k + 3) * 190, s * d, -hash(k + 3) * 150, 7, a);
          }
          break;
        case 'grave':
          this.drawSword(front * 0.5, mix(-330, -60, g), Math.PI, 230, a * 1.2);
          this.ellipse(front * 0.5, 34, 130 * g, 14 * g, ETHER, 4, a);
          break;
        case 'squall':
          for (let k = 0; k < 5; k++) {
            this.crescent(0, -60 - k * 34, 120 + k * 60 * g, t * 0.3 + k, t * 0.3 + k + 2.2, 24, '#7cc6ff', a * 0.7);
          }
          break;
        case 'hecate':
        case 'styx': {
          const n = id === 'styx' ? 9 : 4;
          for (let k = 0; k < n; k++) {
            const q = -0.5 + (k / (n - 1)) * 1.0;
            const d = 60 + g * front * 0.6;
            this.streak(0, -90, Math.cos(q) * d, -90 + Math.sin(q) * d, 8, a, '#ffc7f2');
          }
          break;
        }
        case 'erda_nova':
          this.ellipse(0, -20, front * g, front * 0.5 * g, '#ffe08a', 8, a);
          break;
        case 'aura_wave':
          this.crescent(front * 0.8 * g, 0, 60, -1.2, 1.2, 26, '#a8e4ff', a);
          break;
        case 'spell_storm':
          for (let k = 0; k < 6; k++) {
            const q = (k / 6) * TAU + t * 0.2;
            this.streak(0, -60, Math.cos(q) * 170 * g, -60 + Math.sin(q) * 90 * g, 6, a * 0.7, '#a7b8ff');
          }
          break;
        case 'maestro':
        case 'einheit':
        case 'ruefe':
        case 'dike':
          break; // 필드나 플레이어 쪽에서 그린다
        default:
          if (box) this.slash(front * 0.9, 0, -1.4, mix(-1.2, 1.3, g), 70, '#7cc6ff', a);
          else this.ellipse(0, 20, 40 + g * 60, 60 + g * 40, ETHER, 4, a);
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  /** 앞쪽을 가로로 쓸어내는 납작한 베기. */
  slash(r, tilt, a0, a1, thick, color, alpha, flat = 0.2) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(0, -28);
    ctx.rotate(tilt);
    ctx.scale(1, flat);
    this.crescent(0, 0, r, a0, a1, thick, color, alpha);
    ctx.restore();
  }

  drawSwords(snap) {
    const b = snap.boss.actor;
    const list = snap.swords ?? [];
    const { ctx, f } = this;
    ctx.globalCompositeOperation = 'lighter';
    for (const [i, s] of list.entries()) {
      if (!s) {
        this.swordTrail[i] = null;
        continue;
      }
      // 칼끝은 마지막으로 움직인 방향을 본다
      const old = this.swordTrail[i];
      const [vx, vy] = old ? [s.x - old.x, s.y - old.y] : [0, 0];
      const moving = Math.hypot(vx, vy) > 1;
      const aim = moving ? Math.atan2(-vy, vx) + Math.PI / 2 : old?.aim ?? Math.PI;
      this.swordTrail[i] = { x: s.x, y: s.y, aim };
      // 멈춘 검은 같은 점에 겹치므로 조금 벌려 세운다
      const spread = s.hold > 0 && !s.gather ? (i - 2.5) * 16 : 0;
      const x = s.x + spread;
      const y = sy(s.y + 14) - (s.hold > 0 ? 0 : (i % 3) * 8);
      if (s.passing && s.interval - s.timer < 8) this.drawGlow('ether', x, y, 40, 0.6);
      this.drawSword(x, y, aim, 64, 0.8);
    }
    this.drawBloom(snap.bloom);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /** 블로섬: 검이 있던 자리마다 꽃이 부풀다가 터진다. 터진 뒤에는 잠깐 잔상이 남는다. */
  drawBloom(bloom) {
    if (bloom) this.lastBloom = { ...bloom, end: this.f + bloom.left };
    const b = this.lastBloom;
    if (!b) return;
    const after = this.f - b.end;
    if (after > 14 || after < -200) {
      this.lastBloom = null;
      return;
    }
    const { ctx } = this;
    const grow = bloom ? 0.25 + 0.2 * clamp(1 + after / 72) : mix(0.45, 1, easeOut(clamp(after / 6)));
    const alpha = bloom ? 0.35 + 0.35 * clamp(1 + after / 72) : 1 - clamp(after / 14);
    for (const [k, spot] of b.spots.entries()) {
      if (!spot) continue;
      const [x, y] = [spot[0] + (k - 2.5) * 6, sy(spot[1])];
      const r = b.range * grow * 0.8;
      this.drawGlow('ether', x, y, r, alpha * 0.5);
      ctx.globalAlpha = alpha * 0.5;
      for (let q = 0; q < 6; q++) {
        const a = (q / 6) * TAU + k * 0.35 + this.f * 0.01;
        this.drawSword(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, a + Math.PI / 2, r * 0.6, alpha * 0.5);
      }
    }
    ctx.globalAlpha = 1;
  }

  // ── 위험 요소 ──

  drawMist(m) {
    const def = this.boss.mist;
    const { ctx, f } = this;
    const hw = def.half_width;
    const warn = m.delay > 0;
    const p = warn ? 1 - m.delay / Math.max(1, def.telegraph) : 1;
    const fade = (warn ? 0.4 + p * 0.2 : clamp(m.left / 40, 0.25, 1)) * 0.6;
    ctx.save();
    ctx.beginPath();
    const y0 = Math.max(0, m.y - def.half_height);
    const high = m.y + def.half_height - y0;
    ctx.rect(m.x - hw, sy(y0 + high), hw * 2, high);
    ctx.clip();
    ctx.globalAlpha = fade;
    for (let i = 15; i >= 0; i--) {
      // 4칸 x 4줄에 고르게 놓고 조금씩 흔든다. 위쪽 줄부터 그려 아래쪽이 앞에 온다.
      const r = (62 + hash(i) * 30) * (warn ? 0.7 + p * 0.3 : 1);
      const x = m.x + (((i % 4) + 0.5) / 2 - 1) * (hw - 6) + Math.sin(f * 0.02 + i * 1.9) * 14;
      const y = sy(y0 + 10 + Math.floor(i / 4) * (high / 4) * p + hash(i + 11) * 26) + Math.cos(f * 0.017 + i) * 9;
      ctx.drawImage(this.mistImg, x - r, y - r, r * 2, r * 2);
    }
    ctx.restore();
    // 실제 범위의 테두리: 예고는 점선, 발동 중은 실선
    ctx.strokeStyle = warn ? WARN : '#dcef5a';
    ctx.lineWidth = warn ? 3 : 2;
    ctx.globalAlpha = warn ? 0.9 : 0.8;
    if (warn) ctx.setLineDash([12, 9]);
    ctx.strokeRect(m.x - hw, sy(y0 + high), hw * 2, high);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.fillStyle = warn ? WARN : '#dcef5a';
    ctx.fillRect(m.x - hw * p, FLOOR, hw * 2 * p, 5);
  }

  /** 공격 범위마다 색과 예고 길이를 정해 넘긴다. 앞쪽 칸은 보스, 뒤쪽은 소환수. */
  eachZone(snap, visit) {
    const zones = snap.zones ?? [];
    const minions = snap.minions ?? [];
    const own = zones.length - minions.length;
    zones.forEach((z, i) => {
      if (!z) return;
      const m = i >= own ? minions[i - own] : null;
      const pats = m ? this.boss.minions[m.kind]?.patterns : this.boss.patterns;
      const pat = pats?.[(m ?? snap.boss).actor.pattern];
      const id = pat?.id ?? '';
      const wave = /green/.test(id) ? 'green' : /purple/.test(id) ? 'purple' : null;
      visit(z, { key: `${i}`, wave, bind: id === 'bind_volley', telegraph: pat?.telegraph || 1, touch: !!m && m.downed > 0 });
    });
  }

  zonePath(z, scale = 1) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(z.x_min, FLOOR);
    ctx.lineTo(z.x_min, sy(z.height_left * scale));
    ctx.lineTo(z.x_max, sy(z.height_right * scale));
    ctx.lineTo(z.x_max, FLOOR);
    ctx.closePath();
  }

  drawZones(snap) {
    const { ctx, f } = this;
    for (const e of this.fading) this.drawHitZone(e.z, e.style, (1 - (f - e.born) / 12) * 0.35);
    this.eachZone(snap, (z, style) => {
      if (style.touch) return;
      if (z.frames_to_hit === 0) {
        this.drawHitZone(z, style, 1);
        return;
      }
      const p = clamp(1 - z.frames_to_hit / style.telegraph);
      const color = style.wave ? WAVES[style.wave].edge : WARN;
      if (style.wave) this.drawPillars(z, style.wave, 0.24 + p * 0.14);
      ctx.globalAlpha = 0.13;
      ctx.fillStyle = color;
      this.zonePath(z);
      ctx.fill();
      ctx.globalAlpha = 0.45 + p * 0.3;
      ctx.fillStyle = this.hatch[style.wave ?? 'warn'];
      this.zonePath(z);
      ctx.fill();
      // 바닥부터 차오르며, 끝까지 차면 판정
      ctx.globalAlpha = 0.2 + p * 0.14;
      ctx.fillStyle = color;
      this.zonePath(z, p);
      ctx.fill();
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(z.x_min, sy(z.height_left * p));
      ctx.lineTo(z.x_max, sy(z.height_right * p));
      ctx.stroke();
      ctx.setLineDash([14, 9]);
      ctx.lineWidth = 2.5;
      this.zonePath(z);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    });
    // 쓰러진 잔영에 닿아도 아프다는 표시. 다른 예고에 묻히지 않게 마지막에 그린다.
    this.eachZone(snap, (z, style) => {
      if (!style.touch) return;
      this.zonePath(z);
      ctx.fillStyle = '#ff6a55';
      ctx.globalAlpha = 0.16;
      ctx.fill();
      ctx.strokeStyle = '#ff6a55';
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.85;
      ctx.setLineDash([10, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    });
  }

  drawHitZone(z, { wave, bind }, alpha) {
    const { ctx } = this;
    const hit = bind ? BIND : HIT;
    const color = wave ? WAVES[wave].edge : hit;
    ctx.globalAlpha = 0.34 * alpha;
    ctx.fillStyle = wave ? WAVES[wave].fill : hit;
    this.zonePath(z);
    ctx.fill();
    if (wave) {
      this.drawPillars(z, wave, alpha * 0.86);
    } else {
      // 범위를 가로지르는 핏빛 베기
      const w = z.x_max - z.x_min;
      const h = Math.max(z.height_left, z.height_right);
      const cx = (z.x_min + z.x_max) / 2;
      for (let k = 0; k < 3; k++) {
        const y = sy(h * (0.25 + k * 0.25));
        this.streak(cx - w * 0.5, y + 16, cx + w * 0.5, y - 16, 15 - k * 2, alpha * 0.75, k === 1 ? '#fff1e2' : bind ? '#7fb8ff' : '#ff8168');
      }
    }
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    this.zonePath(z);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  drawPillars(z, wave, alpha) {
    const { ctx } = this;
    const w = z.x_max - z.x_min;
    const n = Math.max(1, Math.round(w / 48));
    const step = w / n;
    ctx.globalAlpha = clamp(alpha);
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const h = Math.min(500, mix(z.height_left, z.height_right, u));
      ctx.drawImage(this.bone[wave], 0, 0, 112, h * 2, z.x_min + i * step, sy(h), step, h);
    }
    ctx.globalAlpha = 1;
  }

  drawThreads(gim) {
    const def = this.boss.gimmick?.threads ?? {};
    const { ctx, f } = this;
    ctx.lineCap = 'round';
    for (const t of gim.threads ?? []) {
      if (!t || t.delay > def.telegraph) continue;
      // 손톱 끝에서 시작해 바닥까지. 손이 내려오는 동안은 손을 따라간다.
      const show = t.delay > 0 ? easeOut(clamp((def.telegraph - t.delay) / HAND_IN)) : 1;
      const from = (FINGER_DROP - (1 - show) * HAND_HIDE) / t.top;
      const y0 = sy(t.top);
      const at = (q) => [mix(t.x_top, t.x_bottom, q), mix(y0, FLOOR, q)];
      const line = (color, width, alpha, to = 1) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(...at(from));
        ctx.lineTo(...at(to));
        ctx.stroke();
      };
      if (t.delay > 0) {
        const p = clamp(1 - t.delay / (def.telegraph || 60));
        // 초록 궤적이 먼저 바닥까지 닿고, 빛이 바닥에 도착하는 순간 붉은 실이 된다
        const reach = mix(from, 1, easeOut(clamp(p * 3)));
        const pulse = 0.85 + 0.15 * Math.sin(f * 0.3);
        line('#7dff2a', 9, 0.16 + p * 0.12, reach);
        line('#c8ff4a', 2.5, (0.6 + p * 0.35) * pulse, reach);
        const [bx, by] = at(mix(from, 1, p));
        this.drawGlow('green', bx, by, 18, 0.95);
        if (reach >= 1) this.ellipse(t.x_bottom, FLOOR + 3, 18, 4, p > 0.75 ? '#ff6a4a' : '#c8ff4a', 2.5, 0.45 + p * 0.5);
      } else {
        const w = (def.half_thickness ?? 6) * 2;
        line('#ff2a1c', w * 2.4, 0.3);
        line('#ff2418', w, 0.95);
        line('#ffd9c8', w * 0.32, 1);
        this.drawGlow('red', t.x_bottom, FLOOR, 44, 0.9);
      }
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
  }

  drawProjectile(p) {
    const { ctx, f } = this;
    const y = sy(p.y);
    const falling = Math.abs(p.vy) > 1;
    ctx.save();
    ctx.translate(p.x, y);
    if (falling) {
      // 영혼 조각: 꼬리가 달린 붉은 수정
      const a = Math.atan2(-p.vy, p.vx);
      for (let k = 3; k > 0; k--) this.drawGlow('red', -Math.cos(a) * k * 13, -Math.sin(a) * k * 13, 24 - k * 4, 0.45);
      this.drawGlow('red', 0, 0, 40, 0.8);
      ctx.rotate(f * 0.08);
      const r = p.half_width * 1.15;
      ctx.fillStyle = '#ff5d72';
      ctx.strokeStyle = '#ffe1e4';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.75, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.75, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      const dir = p.vx < 0 ? -1 : 1;
      for (let k = 4; k > 0; k--) this.drawGlow('green', -dir * k * 15, Math.sin(f * 0.4 + k) * 3, 30 - k * 4, 0.4);
      this.drawGlow('green', 0, 0, 46, 0.7);
      ctx.scale((dir * p.half_width) / 22, p.half_height / 14);
      this.skull(20, '#eafbe0', '#123018');
    }
    ctx.restore();
  }

  skull(r, color, hole) {
    const { ctx } = this;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, -r * 0.12, r * 0.86, 0, TAU);
    ctx.fill();
    ctx.fillRect(-r * 0.45, r * 0.4, r * 0.9, r * 0.5);
    ctx.fillStyle = hole;
    ctx.beginPath();
    ctx.ellipse(-r * 0.32, -r * 0.05, r * 0.2, r * 0.26, 0, 0, TAU);
    ctx.ellipse(r * 0.38, -r * 0.05, r * 0.2, r * 0.26, 0, 0, TAU);
    ctx.fill();
    ctx.fillRect(-r * 0.16, r * 0.62, r * 0.07, r * 0.28);
    ctx.fillRect(r * 0.12, r * 0.62, r * 0.07, r * 0.28);
  }

  // ── 보스와 소환수 ──

  /** 단계별 진행도로 자세를 섞는다: 예고(당김) → 판정(휘두름) → 후딜(복귀). */
  bossPose(actor, pat) {
    const { phase, left } = actor;
    if (phase === 'idle' || !pat) return { ...REST, swing: 0 };
    const [wind, strike] = poseFor(pat.id);
    const blend = (a, b, t) => ({
      hx: mix(a.hx, b.hx, t),
      hy: mix(a.hy, b.hy, t),
      a: mix(a.a, b.a, t),
      lean: mix(a.lean, b.lean, t),
    });
    if (phase === 'telegraph') {
      const t = clamp((1 - left / Math.max(1, pat.telegraph)) * 2.2);
      return { ...blend(REST, wind, easeOut(t)), swing: 0 };
    }
    if (phase === 'active') {
      const t = clamp((pat.active - left + 1) / Math.min(6, Math.max(1, pat.active)));
      return { ...blend(wind, strike, t), swing: t, from: wind.a };
    }
    const done = pat.recovery - left;
    const t = clamp((done - 12) / Math.max(1, pat.recovery - 12));
    const end = { ...strike, a: strike.a > 90 ? strike.a - 360 : strike.a };
    return { ...blend(end, REST, t * t), swing: clamp(1 - done / 10), from: wind.a, to: strike.a };
  }

  drawBoss(b) {
    if (b.away > 0) return; // 영혼베기 연출 동안 자리를 비운다
    const { ctx, f } = this;
    const actor = b.actor;
    const pat = this.boss.patterns[actor.pattern];
    const bound = b.bound > 0;
    const pose = bound ? { hx: 34, hy: -78, a: -62, lean: 10, swing: 0 } : this.bossPose(actor, pat);
    const time = bound ? 0 : f;
    const hover = bound ? 0 : -5 - Math.sin(f * 0.045) * 4;
    const phase = actor.phase;

    // 순간이동: 예고 동안 흩어지고, 후딜 앞부분에 다시 모인다
    let alpha = 1;
    if (pat?.teleport === 'active' && !bound) {
      if (phase === 'telegraph') alpha = clamp(actor.left / pat.telegraph, 0.12, 1);
      if (phase === 'recovery') alpha = clamp((pat.recovery - actor.left) / 14, 0.2, 1);
      if (phase !== 'idle' && alpha < 1) {
        for (let k = 0; k < 9; k++) {
          const y = 20 + ((hash(k) * 200 + f * 3) % 210);
          this.drawGlow('purple', actor.x + (hash(k + 4) - 0.5) * 150, sy(y), 26, 0.7 * (1 - alpha));
        }
        this.ellipse(actor.x, FLOOR + 3, 105, 13, '#d08bff', 4, 1 - alpha * 0.6);
      }
    }
    // 영혼베기 직전에는 어둠을 두르다가 그림자만 남기고 떠오르고, 끝나면 연기 속에서 돌아온다
    const grow = shroud(this.reaper);
    alpha *= drawReturn(this, b, grow);
    if (phase === 'telegraph' && !bound && pat?.summon) {
      this.ellipse(actor.x, FLOOR + 3, 130, 15, '#d08bff', 4, 0.8);
      this.drawGlow('purple', actor.x, sy(30), 130, 0.45);
    }

    this.drawAura(b, alpha);
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.beginPath();
    ctx.ellipse(actor.x, FLOOR + 5, 84, 9, 0, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.translate(actor.x, FLOOR + hover);
    ctx.scale(actor.facing < 0 ? -1 : 1, 1);
    ctx.globalAlpha = alpha;
    if (pose.swing > 0 && /slash|swing/.test(pat?.id ?? '')) {
      const from = rad(pose.from);
      const to = rad(pose.to ?? pose.a);
      if (to - from > 0.1) {
        // 몸 둘레의 잔상일 뿐이라 옅게 둔다. 실제 범위는 예고 상자가 알려 준다
        const start = mix(from, to, 0.25 * pose.swing);
        this.crescent(20, -100, 205, start, to, 58, '#7d1230', pose.swing * 0.45);
        this.crescent(20, -100, 205, mix(from, to, 0.4), to, 30, '#ff5a5a', pose.swing * 0.5);
        this.crescent(20, -100, 206, mix(from, to, 0.62), to, 9, '#ffe9e0', pose.swing * 0.6);
      }
      ctx.globalAlpha = alpha;
    }
    ctx.rotate(rad(pose.lean) * 0.5);
    const charging = phase === 'telegraph' && !bound;
    // 예고 중에는 노란 눈과 낫이 묻히지 않게 번쩍임을 줄인다
    const flinch = clamp(1 - (f - this.flinchAt) / 7) * (charging ? 0.35 : 1);
    this.bossFigure({ ...pose, grow, flinch }, time, charging, bound);
    ctx.restore();
    ctx.globalAlpha = 1;

    if (bound) this.drawBind(actor.x, b.bound);
    if (b.mark_left > 0) {
      const y = sy(this.boss.body.height + 34) + Math.sin(f * 0.08) * 4;
      this.drawGlow('ether', actor.x, y, 34, 0.7);
      this.drawSword(actor.x, y, Math.PI, 46, 1);
    }
  }

  /** 등 뒤의 붉은 기운. 페이즈가 오를수록 짙고 높다. */
  drawAura({ actor, hp }, alpha) {
    if (alpha <= 0) return;
    const { f } = this;
    const ratio = hp / this.bossMaxHp;
    const phase = this.boss.phase_thresholds?.filter((at) => ratio <= at).length ?? 0;
    this.drawGlow('red', actor.x, sy(108), 170 + phase * 12, (0.26 + phase * 0.07) * alpha);
    for (let k = 0; k < phase * 4; k++) {
      const p = (hash(k + 31) + f * (0.007 + hash(k) * 0.006)) % 1;
      const x = actor.x + (hash(k + 13) - 0.5) * 170 + Math.sin(f * 0.05 + k) * 8;
      const y = sy(6 + p * (170 + phase * 26));
      const l = 16 + 22 * hash(k + 5);
      this.streak(x, y + l, x + Math.sin(f * 0.08 + k) * 5, y - l, 3.4 * (1 - p) + 0.8, 0.5 * Math.sin(p * Math.PI) * alpha, k % 3 ? '#e0304a' : '#ff9a7a');
    }
  }

  bossFigure(pose, time, charging, bound) {
    const { ctx, grad } = this;
    const sway = (k, amp) => Math.sin(time * 0.05 + k) * amp;
    ctx.lineJoin = 'round';
    if (pose.grow > 0) cloak(ctx, pose.grow, time, pose.flow);

    // 뒷머리: 등 뒤로 길게 흐르는 가닥들
    ctx.fillStyle = grad.hair;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const ex = -118 + i * 21 + sway(i * 0.8, 9) + (pose.flow ?? 0) * 34;
      const ey = -14 - i * 5 - Math.abs(3 - i) * 5 + sway(i, 5);
      ctx.moveTo(14, -196);
      ctx.bezierCurveTo(-46 + i * 4, -206, -34 - (5 - i) * 13, -110, ex, ey);
      ctx.bezierCurveTo(-34 - (5 - i) * 8, -72, -10, -112, 10, -160);
    }
    // 뒤에서 드는 붉은빛. 칠보다 먼저 그어 바깥 테두리만 남긴다. 맞으면 밝아진다
    const flinch = pose.flinch ?? 0;
    const rim = flinch > 0 ? `rgb(255,${Math.round(mix(96, 236, flinch))},${Math.round(mix(110, 200, flinch))})` : '#ff606e';
    ctx.strokeStyle = rim;
    ctx.lineWidth = 4 + flinch * 3;
    ctx.stroke();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,150,155,.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      ctx.moveTo(-6, -192);
      ctx.bezierCurveTo(-48 + i * 6, -176, -44 - i * 4, -100, -96 + i * 24 + sway(i, 8), -36 - i * 6);
    }
    ctx.stroke();

    // 드레스: 해진 밑단
    ctx.fillStyle = grad.gown;
    ctx.strokeStyle = flinch > 0 ? rim : '#b0588c';
    ctx.lineWidth = 2 + flinch * 2;
    ctx.beginPath();
    ctx.moveTo(-13, -122);
    ctx.bezierCurveTo(-24, -84, -56, -50, -66 + sway(1, 5), -2);
    for (let i = 0; i < 6; i++) {
      const x0 = -66 + i * 21;
      ctx.lineTo(x0 + 11 + sway(i, 3), -16 + (i % 2) * 5);
      ctx.lineTo(x0 + 21 + sway(i + 1, 4), i % 2 ? -3 : 3);
    }
    ctx.bezierCurveTo(42, -52, 25, -84, 17, -122);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // 주름: 어두운 골과 밝은 결
    for (const [color, width, dx] of [['rgba(12,3,18,.55)', 5, 0], ['rgba(214,140,206,.4)', 1.4, 4]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (const x of [-40, -18, 6, 28]) {
        ctx.moveTo(x * 0.2 + dx * 0.4, -108);
        ctx.quadraticCurveTo(x * 0.6 + dx, -60, x + dx + sway(x, 3), -15);
      }
      ctx.stroke();
    }
    // 앞자락의 금실 장식
    ctx.strokeStyle = '#c9a050';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(4, -114);
    ctx.quadraticCurveTo(10, -66, 17 + sway(2, 3), -20);
    ctx.moveTo(-1, -114);
    ctx.quadraticCurveTo(-3, -66, -5 + sway(2, 3), -20);
    ctx.stroke();

    // 상체
    ctx.fillStyle = '#351537';
    ctx.beginPath();
    ctx.moveTo(-14, -118);
    ctx.quadraticCurveTo(-21, -140, -17, -156);
    ctx.lineTo(22, -156);
    ctx.quadraticCurveTo(27, -138, 17, -118);
    ctx.fill();
    ctx.strokeStyle = 'rgba(224,185,90,.75)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      ctx.moveTo(-3, -140 + k * 5);
      ctx.lineTo(9, -136 + k * 5);
      ctx.moveTo(9, -140 + k * 5);
      ctx.lineTo(-3, -136 + k * 5);
    }
    ctx.stroke();
    ctx.fillStyle = grad.flesh;
    ctx.beginPath();
    ctx.moveTo(-17, -156);
    ctx.quadraticCurveTo(2, -166, 22, -156);
    ctx.lineTo(4, -143);
    ctx.fill();
    ctx.fillRect(-2, -172, 10, 16);
    ctx.fillStyle = '#e0b95a';
    ctx.fillRect(-14, -121, 32, 5);
    // 목걸이와 붉은 보석
    ctx.fillStyle = '#2a0c1c';
    ctx.fillRect(-3, -166, 12, 3.5);
    ctx.fillStyle = '#ff3b52';
    ctx.beginPath();
    ctx.arc(4, -159, 2.6, 0, TAU);
    ctx.arc(2, -118.5, 3.2, 0, TAU);
    ctx.fill();

    this.limb(-14, -152, bound ? -38 : 10, bound ? -96 : -112, 9, '#b98f94'); // 뒤쪽 팔
    this.cuff(-14, -152, bound ? -38 : 10, bound ? -96 : -112);

    // 머리
    ctx.fillStyle = '#f0d6cd';
    ctx.beginPath();
    ctx.moveTo(-6, -196);
    ctx.quadraticCurveTo(8, -206, 20, -196);
    ctx.quadraticCurveTo(24, -184, 18, -174);
    ctx.quadraticCurveTo(13, -166, 8, -168);
    ctx.quadraticCurveTo(-7, -172, -6, -196);
    ctx.fill();
    // 눈가의 그늘
    ctx.fillStyle = 'rgba(90,20,50,.45)';
    ctx.beginPath();
    ctx.ellipse(14, -187, 7, 3.6, -0.15, 0, TAU);
    ctx.fill();
    ctx.fillStyle = charging ? '#ffe45e' : '#ff3b52';
    ctx.beginPath();
    ctx.moveTo(8, -186);
    ctx.lineTo(19, -189);
    ctx.lineTo(17, -183);
    ctx.fill();
    ctx.strokeStyle = '#8f2036';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(11, -175);
    ctx.lineTo(17, -176);
    ctx.stroke();
    ctx.fillStyle = grad.hair;
    ctx.beginPath();
    ctx.moveTo(21, -193);
    ctx.quadraticCurveTo(12, -214, -8, -202);
    ctx.quadraticCurveTo(-26, -184, -13, -146 + sway(2, 3));
    ctx.quadraticCurveTo(-6, -166, -1, -184);
    ctx.quadraticCurveTo(10, -188, 21, -193);
    ctx.fill();
    // 뼈 관
    ctx.fillStyle = '#e6dfc2';
    ctx.strokeStyle = '#6b4a3a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const [x, h, w] of [[-10, 20, 4.5], [1, 32, 5.5], [12, 23, 4.5], [19, 14, 3]]) {
      ctx.moveTo(x - w, -201);
      ctx.quadraticCurveTo(x - w * 0.5, -202 - h * 0.5, x + (x - 1) * 0.5, -202 - h);
      ctx.quadraticCurveTo(x + w, -202 - h * 0.4, x + w, -202);
    }
    ctx.fill();
    ctx.stroke();

    if (pose.grow > 0) hood(this, pose.grow, time, pose.flow);
    if (pose.bare) return; // 낫과 앞쪽 팔은 부르는 쪽에서 그린다
    this.scythe(pose, charging);
    this.limb(16, -151, pose.hx, pose.hy, 10, '#e2c0b8');
    this.cuff(16, -151, pose.hx, pose.hy);
  }

  /** 팔꿈치 아래로 퍼지는 소맷자락. 팔과 같은 꺾임을 쓴다. */
  cuff(x0, y0, x1, y1) {
    const { ctx, f } = this;
    const [mx, my] = elbow(x0, y0, x1, y1);
    const [ex, ey] = [mix(mx, x1, 0.72), mix(my, y1, 0.72)];
    ctx.fillStyle = '#4a1d4c';
    ctx.strokeStyle = '#c05a8e';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0 - 6);
    ctx.lineTo(mx, my - 7);
    ctx.lineTo(ex, ey - 6);
    ctx.lineTo(ex - 1, ey + 8);
    ctx.lineTo(mix(mx, ex, 0.6) - 4, Math.max(my, ey) + 26 + Math.sin(f * 0.06) * 2);
    ctx.lineTo(mx - 3, my + 9);
    ctx.lineTo(x0 - 3, y0 + 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  /** 어깨에서 손까지 두 마디 팔. */
  limb(x0, y0, x1, y1, w, color) {
    const { ctx } = this;
    const [mx, my] = elbow(x0, y0, x1, y1);
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(mx, my);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  /** 예고 중에는 날이 노랗게 달아오른다. */
  scythe(pose, charging) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(pose.hx, pose.hy);
    ctx.rotate(rad(pose.a));
    ctx.scale(SCYTHE_SCALE, SCYTHE_SCALE);
    if (charging) greatScythe(ctx, 1.6, '#ffe45e');
    else greatScythe(ctx, 0.4);
    ctx.restore();
  }

  drawBind(x, left) {
    const { f } = this;
    const a = left < 60 ? 0.45 + 0.35 * Math.sin(f * 0.6) : 0.85; // 풀리기 1초 전부터 깜빡임
    for (let k = 0; k < 4; k++) {
      this.ellipse(x, sy(36 + k * 44), 92 - k * 9, 15, k % 2 ? '#ffffff' : '#6fc3ff', 5, a);
    }
    for (let k = 0; k < 4; k++) {
      const s = k < 2 ? -1 : 1;
      this.drawSword(x + s * 96, sy(k % 2 ? 145 : 55), s < 0 ? Math.PI / 2 : -Math.PI / 2, 84, a);
    }
  }

  drawMinion(m) {
    const def = this.boss.minions[m.kind];
    if (!def) return;
    const { ctx, f } = this;
    const { x, facing, phase, pattern, left } = m.actor;
    const { width: w, height: h } = def.body;
    const pat = def.patterns[pattern];
    // 자세 하나로 표현: -1 뒤로 당김, 1 앞으로 뻗음
    let reach = Math.sin(f * 0.06) * 0.1;
    if (phase === 'telegraph') reach = -easeOut(clamp(1 - left / Math.max(1, pat?.telegraph)));
    if (phase === 'active') reach = 1;
    if (phase === 'recovery') reach = clamp(left / Math.max(1, pat?.recovery));
    const fadeOut = m.life < 60 ? 0.35 + 0.35 * Math.sin(f * 0.5) + 0.2 : 1;

    ctx.fillStyle = 'rgba(0,0,0,.4)';
    ctx.beginPath();
    ctx.ellipse(x, FLOOR + 4, w * 0.55, 7, 0, 0, TAU);
    ctx.fill();
    ctx.save();
    ctx.translate(x, FLOOR);
    ctx.scale(((facing < 0 ? -1 : 1) * w) / 90, h / 110);
    ctx.globalAlpha = fadeOut;
    if (m.downed > 0) this.downedFigure(m, def);
    else if (/lotus/.test(def.id)) this.lotusFigure(reach);
    else if (/damien/.test(def.id)) this.damienFigure(reach);
    else this.echoFigure(reach, phase === 'telegraph');
    ctx.restore();
    ctx.globalAlpha = 1;

    if (m.downed > 0) {
      if (m.revives > 0) this.bar(x, sy(h * 0.5 + 18), 64, 5, 1 - m.downed / Math.max(1, def.downed_frames), '#c98bff');
    } else if (def.hp) {
      this.bar(x, sy(h + 16), 70, 5, m.hp / def.hp, '#c6e84a');
    }
  }

  echoFigure(reach, charging) {
    const { ctx, f, grad } = this;
    const s = (k) => Math.sin(f * 0.07 + k) * 4;
    // 웅크린 그림자: 안개 같은 아랫단, 긴 발톱
    ctx.fillStyle = grad.echo;
    ctx.strokeStyle = '#b9cf57';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-34, 0);
    ctx.bezierCurveTo(-54 + s(0), -46, -36, -98, 2 + reach * 8, -106);
    ctx.bezierCurveTo(34 + reach * 8, -106, 40, -68, 32, -42);
    ctx.lineTo(40 + s(1), -2);
    ctx.lineTo(24, -13);
    ctx.lineTo(12 + s(2), 0);
    ctx.lineTo(-4, -12);
    ctx.lineTo(-18 + s(3), 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    this.limb(8, -66, 34 + reach * 24, -40 - Math.max(0, -reach) * 52, 8, '#52632a');
    ctx.strokeStyle = '#eaf2b0';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let k = -1; k <= 1; k++) {
      const x = 34 + reach * 24;
      const y = -40 - Math.max(0, -reach) * 52;
      ctx.moveTo(x, y);
      ctx.lineTo(x + 18, y + k * 9 + 5);
    }
    ctx.stroke();
    ctx.fillStyle = charging ? '#ff8a3c' : '#f7ff7a';
    ctx.beginPath();
    ctx.ellipse(12 + reach * 8, -84, 5, 3.4, 0.3, 0, TAU);
    ctx.ellipse(27 + reach * 8, -84, 4.4, 3.2, -0.3, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#f7ff7a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(8 + reach * 8, -71);
    for (let k = 1; k < 6; k++) ctx.lineTo(8 + k * 4 + reach * 8, k % 2 ? -66 : -72);
    ctx.stroke();
  }

  lotusFigure(reach) {
    const { ctx, f } = this;
    // 공중에 뜬 기계 인형: 케이블 날개와 핵
    const bob = Math.sin(f * 0.06) * 4;
    ctx.translate(0, -8 + bob);
    ctx.strokeStyle = '#8f6bd8';
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      ctx.moveTo(-6, -70);
      ctx.quadraticCurveTo(-46, -112 + k * 34, -58 - reach * 8, -70 + k * 30 + Math.sin(f * 0.08 + k) * 7);
    }
    ctx.stroke();
    ctx.fillStyle = '#272338';
    ctx.strokeStyle = '#a58cf0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-18, -78);
    ctx.lineTo(20, -78);
    ctx.lineTo(12, -38);
    ctx.lineTo(18, 0);
    ctx.lineTo(2, -28);
    ctx.lineTo(-14, 0);
    ctx.lineTo(-10, -38);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    this.drawGlow('purple', 2, -58, 20 + Math.abs(reach) * 14, 0.95);
    ctx.fillStyle = '#f2dcff';
    ctx.beginPath();
    ctx.arc(2, -58, 6, 0, TAU);
    ctx.fill();
    this.limb(14, -74, 34 + reach * 14, -56 - Math.abs(reach) * 24, 7, '#5a5080');
    ctx.fillStyle = '#d9cfe0';
    ctx.beginPath();
    ctx.ellipse(5, -92, 11, 13, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#6a4bb5';
    ctx.beginPath();
    ctx.moveTo(17, -98);
    ctx.quadraticCurveTo(4, -116, -10, -104);
    ctx.quadraticCurveTo(-24, -86, -18, -66);
    ctx.quadraticCurveTo(-6, -80, -2, -94);
    ctx.fill();
    ctx.fillStyle = '#ff5cf0';
    ctx.fillRect(8, -94, 8, 3);
  }

  damienFigure(reach) {
    const { ctx, f } = this;
    // 외날개 검사: 붉은 대검
    ctx.fillStyle = '#31101c';
    ctx.strokeStyle = '#c23a4c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-6, -72);
    ctx.quadraticCurveTo(-46, -124 + Math.sin(f * 0.08) * 6, -66, -92);
    ctx.lineTo(-50, -82);
    ctx.lineTo(-58, -58);
    ctx.lineTo(-38, -62);
    ctx.lineTo(-38, -40);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1c1a24';
    ctx.strokeStyle = '#79707f';
    ctx.beginPath();
    ctx.moveTo(-16, -80);
    ctx.lineTo(18, -80);
    ctx.lineTo(14, -44);
    ctx.lineTo(22, 0);
    ctx.lineTo(8, 0);
    ctx.lineTo(0, -34);
    ctx.lineTo(-10, 0);
    ctx.lineTo(-24, 0);
    ctx.lineTo(-13, -44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#d3bdb8';
    ctx.beginPath();
    ctx.ellipse(4, -92, 11, 12, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ece7ea';
    ctx.beginPath();
    ctx.moveTo(16, -96);
    ctx.quadraticCurveTo(4, -114, -10, -100);
    ctx.lineTo(-14, -82);
    ctx.lineTo(-3, -92);
    ctx.fill();
    ctx.fillStyle = '#c23a4c';
    ctx.beginPath();
    ctx.moveTo(-4, -104);
    ctx.lineTo(-10, -122);
    ctx.lineTo(4, -106);
    ctx.fill();
    ctx.fillRect(7, -94, 7, 3);
    const hx = 26 + reach * 10;
    const hy = -58 - Math.max(0, -reach) * 26;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(reach < 0 ? -1.9 * -reach - 0.4 : mix(-0.4, 0.15, reach));
    ctx.fillStyle = '#e2384c';
    ctx.strokeStyle = '#ffc2c2';
    ctx.beginPath();
    ctx.moveTo(4, -6);
    ctx.lineTo(54, -9);
    ctx.lineTo(70, 0);
    ctx.lineTo(54, 7);
    ctx.lineTo(4, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    this.limb(14, -76, hx, hy, 8, '#3a3444');
  }

  downedFigure(m) {
    const { ctx, f } = this;
    ctx.fillStyle = '#1b2212';
    ctx.strokeStyle = m.revives > 0 ? '#b57bff' : '#6b7a3a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-46, 0);
    ctx.bezierCurveTo(-40, -24, -14, -20, -6, -34 - Math.sin(f * 0.1) * 3);
    ctx.bezierCurveTo(10, -44, 22, -18, 46, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#c9d667';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (const x of [-4, 10]) {
      ctx.moveTo(x - 3, -22);
      ctx.lineTo(x + 3, -16);
      ctx.moveTo(x + 3, -22);
      ctx.lineTo(x - 3, -16);
    }
    ctx.stroke();
  }

  // ── 플레이어 ──

  drawPlayer(p) {
    const { ctx, f } = this;
    const y = sy(p.y);
    if (p.respawn > 0) {
      this.drawDead(p, y);
      return;
    }
    // 뒤에 무엇이 있어도 위치가 보이도록 밑그림자와 후광을 깐다
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.beginPath();
    ctx.ellipse(p.x, FLOOR + 4, 22 * clamp(1 - p.y / 700, 0.4, 1), 5, 0, 0, TAU);
    ctx.fill();
    this.drawGlow('ether', p.x, y - 36, 62, 0.42);

    const flash = f - this.flashAt;
    const up = f - this.upAt;
    if (p.dash_left > 0) {
      for (let k = 3; k > 0; k--) this.playerFigure(p, p.x - Math.sign(p.dash_vx || p.facing) * k * 24, y, 0.34 - k * 0.08);
    } else if (!p.grounded && (flash < 20 || up < 24)) {
      // 지나온 자리에 잔상과 빛의 꼬리를 남긴다
      const fade = 1 - (flash < 20 ? flash / 20 : up / 24);
      const path = this.trail.slice(-Math.min(flash, up) - 1);
      for (let k = 1; k < path.length; k++) {
        const [a, b] = [path[k - 1], path[k]];
        ctx.globalAlpha = 0.5 * fade * (k / path.length);
        ctx.strokeStyle = ETHER;
        ctx.lineWidth = 4 + 16 * (k / path.length);
        ctx.beginPath();
        ctx.moveTo(a.x, sy(a.y + 34));
        ctx.lineTo(b.x, sy(b.y + 34));
        ctx.stroke();
      }
      for (const back of [9, 6, 3]) {
        const at = path[path.length - 1 - back];
        if (at) this.playerFigure(p, at.x, sy(at.y), (0.4 - back * 0.03) * fade);
      }
      ctx.globalAlpha = 1;
    }
    const blink = p.hurt_iframe > 0 && p.iframe === 0 && Math.floor(f / 4) % 2 === 0;
    this.playerFigure(p, p.x, y, blink ? 0.5 : 1);

    if (p.float_left > 0) {
      // 발밑의 부유 고리
      const bob = Math.sin(f * 0.12) * 2;
      this.drawGlow('ether', p.x, y + 2 + bob, 34, 0.5);
      this.ellipse(p.x, y + 4 + bob, 30, 7, '#a8e4ff', 3, 0.7);
    }
    if (p.hp_lock > 0 && p.respawn === 0) {
      // 제단을 해제한 뒤 HP가 깎이지 않는 동안. 끝나기 1초 전부터 깜빡인다
      const a = p.hp_lock < 60 ? 0.35 + 0.35 * Math.sin(f * 0.5) : 0.7;
      this.drawGlow('green', p.x, y - 36, 62, a * 0.7);
      this.ellipse(p.x, y - 36, 42, 52, '#8dffb0', 2.5, a);
    }
    if (p.barrier_left > 0 || p.stance_left > 0) {
      this.ellipse(p.x, sy(p.y + 38), 40, 48, p.stance_left > 0 ? '#ffd27a' : '#8fc4ff', 2 + Math.min(4, p.shield * 12), 0.4);
    }
    if (p.iframe > 0) {
      const a = p.iframe < 20 ? 0.4 + 0.4 * Math.sin(f * 0.7) : 0.9;
      ctx.globalAlpha = a;
      ctx.strokeStyle = '#ffe9a0';
      ctx.fillStyle = 'rgba(255,226,130,.16)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let k = 0; k <= 6; k++) {
        const q = (k / 6) * TAU + Math.PI / 6;
        ctx.lineTo(p.x + Math.cos(q) * 48, y - 36 + Math.sin(q) * 52);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else if (p.reduction_left > 0) {
      this.ellipse(p.x, y - 36, 38, 48, ETHER, 2.5, 0.7);
    }
    if (this.tied) {
      this.drawTied(p, y);
    } else if (p.stun > 0) {
      for (let k = 0; k < 3; k++) {
        const a = f * 0.12 + (k / 3) * TAU;
        const sx = p.x + Math.cos(a) * 24;
        const yy = y - 88 + Math.sin(a) * 6;
        this.streak(sx - 8, yy, sx + 8, yy, 2.5, 1, '#ffe45e');
        this.streak(sx, yy - 8, sx, yy + 8, 2.5, 1, '#ffe45e');
      }
    }
  }

  /** 몸을 감은 줄. 붉은 실은 천장에서 당기고, 속박의 푸른 줄은 바닥에서 올라온다. */
  drawTied(p, y) {
    const { ctx, f } = this;
    const { from, sealed } = this.tied;
    const wrap = easeOut(clamp((f - from) / 14)); // 감기는 정도
    const snap = clamp(1 - p.stun / 9); // 풀리기 직전 끊어지는 정도
    const [dark, color, light] = sealed ? ['#4a0610', '#f0283c', '#ff9a9a'] : ['#0c2a5c', '#4fa4ff', '#d2ecff'];
    const shake = Math.sin(f * 0.9) * 1.2 * (1 - snap);
    const strokes = (path, width) => {
      for (const [c, w] of [[dark, width + 2.5], [color, width], [light, width * 0.35]]) {
        ctx.strokeStyle = c;
        ctx.lineWidth = w;
        ctx.beginPath();
        path();
        ctx.stroke();
      }
    };
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalAlpha = 1 - snap;
    this.drawGlow(sealed ? 'red' : 'ether', p.x, y - 36, 58, 0.45 * (1 - snap));

    // 팽팽한 줄: 끊어지면 바깥으로 튕긴다
    const far = sealed ? sy(620) : FLOOR;
    for (const [k, side] of [-1, -0.4, 0.4, 1].entries()) {
      const x0 = p.x + side * 13 + shake;
      const y0 = y - 52 + Math.abs(side) * 16;
      const x1 = p.x + side * (sealed ? 120 : 62);
      const reach = wrap * (1 - snap * 0.8);
      const bend = Math.sin(f * 0.25 + k * 2) * 3 + side * snap * 50;
      strokes(() => {
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo((x0 + x1) / 2 + bend, (y0 + far) / 2, mix(x0, x1, reach), mix(y0, far, reach));
      }, 2.2);
    }

    // 몸을 도는 고리가 아래부터 차례로 조여든다
    const loops = 6;
    for (let k = 0; k < loops; k++) {
      const t = clamp(wrap * loops - k);
      if (t === 0) continue;
      const cy = y - 11 - k * 8.5 * (p.crouching ? 0.5 : 1);
      const rx = 15 + (1 - t) * 22 + snap * 26 + (k === 2 || k === 3 ? 3 : 0);
      strokes(() => ctx.ellipse(p.x + shake, cy, rx, 5, (k % 2 ? 1 : -1) * 0.2, 0, Math.PI * t), 2.8);
    }
    ctx.restore();
  }

  /**
   * 점프 상태에 따른 자세.
   * legs: 다리마다 [무릎x, 무릎y, 발x, 발y], hand/free: 검을 든 손과 빈손, sx/sy: 늘어남
   */
  bodyPose(p) {
    const { f } = this;
    if (p.grounded) {
      const landed = f - this.landedAt;
      if (landed < 9) {
        const q = 1 - landed / 9; // 무릎을 굽히며 착지
        return { legs: [[-14, -14, -11, -3], [14, -14, 11, -3]], hand: [19, -24, 1.5], free: [-17, -26], sx: 1 + 0.16 * q, sy: 1 - 0.24 * q, lean: 0.1 * q };
      }
      const step = Math.abs(p.vx) > 20 ? Math.sin(f * 0.32) : 0;
      const leg = (x, s) => [x + s * 6, -13, x + s * 11, -4 - Math.max(0, s) * 5];
      return { legs: [leg(-6, -step), leg(6, step)], hand: [15, -29, 0.9], free: [-12 + step * 6, -27], sx: 1, sy: 1, lean: 0 };
    }
    if (f - this.upAt < 24 && p.vy > 0) {
      return { legs: [[-4, -12, -6, 3], [3, -12, 1, 1]], hand: [9, -64, 0.05], free: [-13, -24], sx: 0.9, sy: 1.12, lean: 0 };
    }
    if (f - this.flashAt < 26 && Math.abs(p.vx) > 300) {
      return { legs: [[-14, -19, -29, -17], [-3, -15, -18, -9]], hand: [18, -44, 1.25], free: [-19, -40], sx: 1.06, sy: 0.97, lean: 0.42 };
    }
    if (f - this.tookOffAt < 5) {
      return { legs: [[-9, -11, -13, 2], [4, -12, 0, 2]], hand: [14, -50, 0.5], free: [-14, -50], sx: 0.88, sy: 1.16, lean: 0.06 };
    }
    if (p.vy > 190) {
      return { legs: [[-9, -12, -18, -3], [16, -22, 11, -9]], hand: [15, -48, 0.55], free: [-15, -46], sx: 0.97, sy: 1.05, lean: 0.08 };
    }
    if (p.vy > -190) {
      return { legs: [[-13, -19, -8, -8], [15, -21, 8, -11]], hand: [18, -38, 1.0], free: [-18, -38], sx: 1.02, sy: 0.97, lean: 0.02 };
    }
    return { legs: [[-13, -15, -17, -3], [11, -13, 12, 0]], hand: [18, -55, 0.75], free: [-20, -56], sx: 0.98, sy: 1.03, lean: -0.08 };
  }

  /** 시전 중 검을 든 손: 뒤로 당김 → 앞으로 휘두름 → 잠깐 멈췄다가 원래 자세로. */
  swingPose({ skill, phase, left }, rest) {
    const def = this.cls.skills[skill];
    const back = [-13, -52, -1.25];
    const front = [21, -31, 2.15];
    const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
    const done = (total) => clamp(1 - left / Math.max(1, total));
    if (phase === 'startup') {
      const t = easeOut(done(def.startup));
      return { hand: blend(rest, back, t), lean: -0.13 * t };
    }
    if (phase === 'active') {
      const t = easeOut(clamp((def.active - left + 1) / Math.min(5, Math.max(1, def.active))));
      return { hand: blend(back, front, t), lean: mix(-0.13, 0.17, t) };
    }
    const t = smooth(clamp((done(def.recovery) - 0.3) / 0.7));
    return { hand: blend(front, rest, t), lean: 0.17 * (1 - t) };
  }

  /** 발이 (x, y)에 오는 캐릭터. 키 70, 폭 40. */
  playerFigure(p, x, y, alpha) {
    const { ctx, f, grad, look } = this;
    const stunned = p.stun > 0;
    const act = p.act;
    const air = !p.grounded;
    const pose = this.bodyPose(p);
    const swing = act && this.swingPose(act, pose.hand);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(p.facing < 0 ? -1 : 1, 1);
    // 묶이면 쓰러지지 않고 선 채로 버둥거린다
    if (this.tied && stunned) ctx.rotate(Math.sin(f * 0.5) * 0.05);
    else if (stunned) ctx.rotate(-0.28);
    else ctx.rotate(pose.lean + (swing?.lean ?? 0));
    if (p.crouching) ctx.scale(1.12, 0.52);
    else ctx.scale(pose.sx, pose.sy);
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'round';

    // 뒤쪽 팔과 다리
    if (!act && !stunned) this.limb(-6, -40, ...pose.free, 5.5, look.back);
    ctx.lineCap = 'round';
    for (const [color, width] of [['#0c1026', 9], [look.leg, 6]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      pose.legs.forEach(([kx, ky, fx, fy], k) => {
        ctx.moveTo(k ? 5 : -5, -22);
        ctx.lineTo(kx, ky);
        ctx.lineTo(fx, fy);
      });
      ctx.stroke();
    }
    // 망토
    const flow = clamp(-p.vx * p.facing * 0.03, -18, 8);
    if (look.scarf) this.scarf(p, flow);
    ctx.fillStyle = look.long ? '#dbeeff' : 'transparent';
    ctx.beginPath();
    ctx.moveTo(-3, -44);
    ctx.quadraticCurveTo(-16 + flow * 0.5, -30, -21 + flow + Math.sin(f * 0.1) * 2, -9 + (air ? clamp(p.vy * 0.045, -30, 6) : 0));
    ctx.lineTo(-6, -15);
    ctx.fill();
    // 몸
    ctx.fillStyle = grad.coat;
    ctx.strokeStyle = '#0c1026';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-9, -44);
    ctx.lineTo(9, -44);
    ctx.lineTo(13, -15);
    ctx.lineTo(-13, -15);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd97a';
    ctx.fillRect(-10, -29, 21, 3);

    // 검을 든 팔: 시전 단계에 따라 뒤로 당겼다가 앞으로 휘두른다
    let hand = pose.hand;
    if (swing) hand = swing.hand;
    else if (stunned) hand = this.tied ? [8, -30, 2.0] : [10, -18, 2.6];
    ctx.save();
    ctx.translate(hand[0], hand[1]);
    ctx.rotate(hand[2]);
    ctx.drawImage(this.swordImg, -7.5, -52, 15, 60);
    ctx.restore();
    this.limb(5, -40, hand[0], hand[1], 6, look.arm);

    // 머리
    ctx.fillStyle = '#ffe3d2';
    ctx.beginPath();
    ctx.arc(1, -56, 12, 0, TAU);
    ctx.fill();
    ctx.fillStyle = look.hair;
    ctx.strokeStyle = look.hairLine;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(14, -57);
    ctx.quadraticCurveTo(12, -72, -2, -71);
    ctx.quadraticCurveTo(-17, -69, -15, -50);
    if (look.long) {
      ctx.quadraticCurveTo(-16 + flow * 0.3, -40, -22 + flow * 0.5, -34);
      ctx.quadraticCurveTo(-9, -36, -6, -52);
    } else {
      ctx.quadraticCurveTo(-9, -50, -6, -56);
    }
    ctx.quadraticCurveTo(4, -56, 14, -57);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#20335e';
    if (stunned) ctx.fillRect(4, -53, 7, 2);
    else ctx.fillRect(6, -55, 3, 6);
    ctx.restore();
  }

  /** 목에서 뒤로 날리는 목도리 두 가닥 */
  scarf(p, flow) {
    const { ctx, f, look } = this;
    const lift = p.grounded ? 0 : clamp(p.vy * 0.03, -20, 8);
    ctx.lineCap = 'round';
    for (const [k, color, w] of [[1, '#9a6f34', 4.5], [0, look.scarf, 4]]) {
      const wave = (q) => Math.sin(f * 0.16 + k * 1.3 + q) * 3;
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(-2, -45);
      ctx.bezierCurveTo(-12, -46 + wave(0), -18 + flow * 0.6, -40 + lift * 0.5 + wave(1), -25 + flow * 1.1, -34 + k * 6 + lift + wave(2));
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }

  drawDead(p, y) {
    const { ctx, f } = this;
    const total = this.boss.respawn?.frames || 120;
    ctx.save();
    ctx.translate(p.x, FLOOR);
    ctx.rotate(-Math.PI / 2);
    ctx.translate(14, 30);
    this.playerFigure({ ...p, vx: 0, vy: 0, grounded: true, stun: 0, act: null, crouching: false, facing: 1 }, 0, 0, 0.6);
    ctx.restore();
    // 떠오르는 혼과 부활까지 남은 시간
    const cy = Math.min(y, FLOOR) - 92 + Math.sin(f * 0.07) * 5;
    this.drawGlow('ether', p.x, cy, 48, 0.6);
    ctx.save();
    ctx.translate(p.x, cy);
    ctx.globalAlpha = 0.9;
    this.skull(15, '#dcebff', '#253a66');
    ctx.restore();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(10,16,30,.7)';
    ctx.beginPath();
    ctx.arc(p.x, cy, 27, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = ETHER;
    ctx.beginPath();
    ctx.arc(p.x, cy, 27, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(1 - p.respawn / total));
    ctx.stroke();
  }

  // ── 짧은 효과와 숫자 ──

  /** 타격 불꽃: 번쩍이는 심과 맞은 반대쪽으로 튀는 파편 */
  drawSparks() {
    const { ctx, f } = this;
    const [glow, color] = this.look.long ? ['ether', '#a8e2ff'] : ['gold', '#ffd98a'];
    ctx.globalCompositeOperation = 'lighter';
    for (const { x, y, dir, n, born, life, size } of this.sparks) {
      const t = clamp((f - born) / life);
      const out = easeOut(t);
      const a = 1 - t;
      const cy = sy(y);
      this.drawGlow(glow, x, cy, 46 * size * (1 - t * 0.5), 0.75 * a * a);
      const l = 40 * size * (1 - t);
      const q = (hash(n + 2) - 0.5) * 1.1;
      for (const [turn, k] of [[q, 1], [q + Math.PI / 2, 0.55]]) {
        const [cx, sx] = [Math.cos(turn) * l * k, Math.sin(turn) * l * k];
        this.streak(x - cx, cy - sx, x + cx, cy + sx, 4.5 * a, 0.9 * a, '#fff6e4');
      }
      for (let k = 0; k < 6; k++) {
        const angle = (hash(n + k * 3) - 0.5) * 2.3 + (dir > 0 ? Math.PI : 0);
        const d = (24 + hash(n + k * 5) * 62) * out * size;
        const [cx, sx] = [Math.cos(angle), Math.sin(angle)];
        const [px, py] = [x + cx * d, cy + sx * d + 34 * t * t];
        this.streak(px, py, px + cx * 17 * a, py + sx * 17 * a, 2.4 * a + 0.3, a, color);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  drawEffects(layer) {
    const { ctx, f } = this;
    const layers = { auto: 'skill', flash: 'skill', up: 'skill', dust: 'skill', cut: 'back', pillar: 'skill', sigil: 'back', chains: 'skill' };
    for (const e of this.fx) {
      if ((layers[e.type] ?? 'top') !== layer) continue;
      const t = clamp((f - e.born) / e.life);
      switch (e.type) {
        case 'auto': {
          const def = this.cls.skills.find((s) => s.id === e.skill);
          if (def?.hitbox) this.drawSkill(def.id, def.hitbox, f - e.born, 5, e.x, e.y, e.dir);
          break;
        }
        case 'burst':
          this.drawGlow(e.glow, e.x, sy(e.y), e.r * (0.5 + t * 0.5), 0.9 * (1 - t));
          break;
        case 'ring': {
          const color = { gold: '#ffe08a', green: '#7dffa0', purple: '#d08bff', ether: ETHER }[e.glow];
          this.drawGlow(e.glow, e.x, sy(e.y), e.r * 0.7, 0.6 * (1 - t));
          this.ellipse(e.x, sy(e.y), e.r * easeOut(t), e.r * easeOut(t) * 0.5, color, 6 * (1 - t) + 1, 1 - t);
          break;
        }
        case 'skull':
          ctx.save();
          ctx.translate(e.x, sy(e.y + 40 * easeOut(t)));
          ctx.globalAlpha = 1 - t * t;
          this.skull(17, '#ff5a5a', '#3a0508');
          ctx.restore();
          break;
        case 'dust':
          for (let k = 0; k < 6; k++) {
            const side = e.dir || (k % 2 ? 1 : -1);
            const d = easeOut(t) * e.spread * (0.4 + hash(k) * 0.9);
            ctx.globalAlpha = 0.5 * (1 - t);
            ctx.fillStyle = '#c9d3a4';
            ctx.beginPath();
            ctx.arc(e.x + side * (8 + d), FLOOR - 3 - hash(k + 3) * 14 * easeOut(t), 3 + t * 6, 0, TAU);
            ctx.fill();
          }
          break;
        case 'flash':
          this.drawFlashJump(e, t);
          break;
        case 'up':
          this.drawUpJump(e, t);
          break;
        case 'pillar':
          this.drawPillar(e, t);
          break;
        case 'sigil':
          this.drawSigil(e, t);
          break;
        case 'chains':
          this.drawChains(e, t);
          break;
        case 'cut':
          drawSplitSkulls(this, f - e.born, e);
          break;
      }
    }
    ctx.globalAlpha = 1;
  }

  /** 제단이 생기거나 정화될 때 솟는 빛기둥 */
  drawPillar({ x, glow, color, w }, t) {
    const { ctx } = this;
    const a = Math.sin(Math.min(1, t * 3) * Math.PI * 0.5) * (1 - t);
    const top = -this.cam.y;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.7 * a;
    ctx.drawImage(this.glow[glow], 0, 40, 128, 48, x - w, top, w * 2, FLOOR - top);
    for (let k = 0; k < 9; k++) {
      const p = (hash(k) + t * (0.7 + hash(k + 3))) % 1;
      const px = x + (hash(k + 6) - 0.5) * w * 1.5;
      const y = sy(p * 420);
      this.streak(px, y + 20, px, y - 20, 2.6, a, color);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /** 소환할 때 보스 발밑에 도는 마법진 */
  drawSigil({ x, r }, t) {
    const { ctx } = this;
    const a = 1 - t * t;
    const size = r * easeOut(clamp(t * 2.5));
    const turn = t * 1.6;
    this.drawGlow('purple', x, FLOOR, size, 0.5 * a);
    this.ellipse(x, FLOOR + 3, size, size * 0.15, '#e0a8ff', 3, a);
    this.ellipse(x, FLOOR + 3, size * 0.74, size * 0.11, '#a55cf0', 2, a);
    ctx.globalAlpha = a;
    ctx.strokeStyle = '#c98bff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const from of [0, Math.PI / 3]) {
      for (let k = 0; k <= 3; k++) {
        const q = turn + from + (k / 3) * TAU;
        ctx[k ? 'lineTo' : 'moveTo'](x + Math.cos(q) * size * 0.74, FLOOR + 3 + Math.sin(q) * size * 0.11);
      }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** 바인드: 사방에서 날아와 조이는 사슬 */
  drawChains({ x, y }, t) {
    const { ctx } = this;
    const pull = easeOut(clamp(t * 2.4));
    const a = 1 - smooth(clamp((t - 0.55) / 0.45));
    ctx.save();
    ctx.globalAlpha = a;
    ctx.lineWidth = 3;
    for (const q of [-2.6, -0.54, 0.4, 2.74]) {
      const [c, s] = [Math.cos(q), Math.sin(q)];
      for (let k = 0; k < 9; k++) {
        const d = 60 + k * 21 + (1 - pull) * 190;
        ctx.strokeStyle = k % 2 ? '#e6f6ff' : '#6fc3ff';
        ctx.beginPath();
        ctx.ellipse(x + c * d, Math.min(sy(y) + s * d, FLOOR - 4), 12, k % 2 ? 3 : 7, q, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 플래시 점프: 뒤로 터지는 고리와 부채꼴 칼날 날개. */
  drawFlashJump({ x, y, dir }, t) {
    const { ctx } = this;
    const out = easeOut(t);
    const a = 1 - t;
    this.drawGlow('ether', x, sy(y), 90 * (0.6 + out * 0.6), 0.9 * a);
    this.ellipse(x - dir * out * 20, sy(y), 10 + out * 16, 24 + out * 48, '#e4f7ff', 5 * a + 1, a);
    ctx.save();
    ctx.translate(x, sy(y));
    ctx.scale(-dir, 1); // 뒤쪽이 +x
    for (const [q, len] of [[-0.62, 118], [-0.3, 150], [0.02, 128], [0.34, 88]]) {
      const l = len * (0.35 + out * 0.65);
      this.streak(6, 0, Math.cos(q) * l, Math.sin(q) * l, 9 * a + 1, a, '#8fd4ff');
      this.streak(6, 0, Math.cos(q) * l * 0.8, Math.sin(q) * l * 0.8, 4 * a, a, '#ffffff');
    }
    ctx.restore();
  }

  /** 윗점프: 발밑의 고리와 위로 솟는 빛기둥. */
  drawUpJump({ x, y }, t) {
    const out = easeOut(t);
    const a = 1 - t;
    const base = sy(y);
    this.drawGlow('ether', x, base - 20, 80, 0.8 * a);
    this.ellipse(x, base, 18 + out * 62, 4 + out * 11, '#e4f7ff', 5 * a + 1, a);
    this.ellipse(x, base - 60 * out, 14 + out * 34, 3 + out * 7, ETHER, 4 * a + 1, a * 0.8);
    for (const [dx, len] of [[-30, 120], [-15, 190], [0, 250], [15, 190], [30, 120]]) {
      this.streak(x + dx, base, x + dx * 0.6, base - len * (0.3 + out * 0.7), 6 * a + 1, a * 0.85, dx ? '#8fd4ff' : '#ffffff');
    }
  }

  drawPopups() {
    const { ctx, f } = this;
    for (const q of this.popups) {
      const t = (f - q.born) / q.life;
      const pop = 1 + 0.35 * clamp(1 - (f - q.first) / 6);
      const size = q.size || clamp(19 + Math.log2(1 + q.amount) * 4, 19, 44);
      const col = q.lane % 2 ? 1 : -1;
      // 벽 근처에서도 두 열이 잘리거나 겹치지 않게 한다
      const x = q.size ? q.x : clamp(q.x, this.left + 150, this.right - 150) + col * 62;
      const y = sy(q.y + 26 + Math.floor(q.lane / 2) * 34) - easeOut(t) * 22;
      ctx.globalAlpha = clamp((1 - t) * 2.5);
      this.text(q.text, clamp(x, this.left + 40, this.right - 40), Math.max(110 - this.cam.y, y), Math.round(size * pop), q.color, 'center', 900);
    }
    ctx.globalAlpha = 1;
  }

  /** 화면 밖의 보스와 제단이 어느 쪽에 있는지 가장자리에 알린다. */
  drawEdgeArrows(snap) {
    const half = this.boss.body.width / 2;
    if (!snap.boss.away) this.edgeArrow(snap.boss.actor.x, half, sy(150), '#ff5a6a', this.boss.name ?? '보스');
    const altar = snap.gimmick?.altar;
    if (altar) this.edgeArrow(altar.x, 40, sy(60), '#ffe08a', '제단');
  }

  edgeArrow(x, half, y, color, label) {
    const { ctx, f } = this;
    const dir = x + half < this.left ? -1 : x - half > this.right ? 1 : 0;
    if (!dir) return;
    const tip = (dir < 0 ? this.left + 16 : this.right - 16) + dir * Math.sin(f * 0.12) * 4;
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(4,8,6,.85)';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(tip, y);
    ctx.lineTo(tip - dir * 22, y - 17);
    ctx.lineTo(tip - dir * 15, y);
    ctx.lineTo(tip - dir * 22, y + 17);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    const away = Math.round((dir < 0 ? this.left - x : x - this.right) / 10) * 10;
    this.text(`${label} ${away}`, tip - dir * 30, y + 5, 15, color, dir < 0 ? 'left' : 'right');
  }

  // ── 디버그 ──

  drawDebug(snap, boxes) {
    const { ctx } = this;
    const box = (b, color, label) => {
      if (!b) return;
      const x0 = clamp(b.x0 ?? 0, this.left - 200, this.right + 200);
      const x1 = clamp(b.x1 ?? this.right, this.left - 200, this.right + 200);
      const y0 = clamp(b.y0 ?? 0, -200, 900);
      const y1 = clamp(b.y1 ?? 900, -200, 900);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(x0, sy(y1), x1 - x0, y1 - y0);
      if (label) this.text(label, x0 + 2, sy(y1) - 5, 13, color, 'left');
    };
    box(boxes?.skill, '#ffe45e', '스킬 판정');
    box(boxes?.boss, '#ff6fae');
    for (const m of boxes?.minions ?? []) box(m, '#ff9d5c');
    box(boxes?.player, '#6fffe0');

    for (const z of snap.zones ?? []) {
      if (!z) continue;
      ctx.strokeStyle = z.frames_to_hit ? '#ffd27a' : '#ff2020';
      ctx.lineWidth = 1.5;
      this.zonePath(z);
      ctx.stroke();
      const x = clamp((z.x_min + z.x_max) / 2, this.left + 60, this.right - 60);
      this.text(z.frames_to_hit ? `${z.frames_to_hit}f` : '판정', x, FLOOR - 8, 15, '#ffffff');
    }
    const half = this.boss.gimmick?.threads?.half_thickness ?? 6;
    for (const t of snap.gimmick?.threads ?? []) {
      if (!t || t.delay > this.boss.gimmick.threads.telegraph) continue;
      ctx.strokeStyle = t.delay ? 'rgba(255,255,255,.6)' : '#ff3030';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const o of [-half, half]) {
        ctx.moveTo(t.x_top + o, sy(t.top));
        ctx.lineTo(t.x_bottom + o, FLOOR);
      }
      ctx.stroke();
      this.text(t.delay ? `${t.delay}` : `${t.active}!`, t.x_bottom, FLOOR + 20, 12, '#d8ffe0');
    }
    for (const q of snap.projectiles ?? []) {
      if (q) box({ x0: q.x - q.half_width, x1: q.x + q.half_width, y0: q.y - q.half_height, y1: q.y + q.half_height }, '#ff3030');
    }

    const p = snap.player;
    const skill = p.act && this.cls.skills[p.act.skill];
    const PHASE = { startup: '선딜', active: '판정', recovery: '후딜', telegraph: '예고', idle: '대기' };
    const state = skill ? `${skill.name} ${PHASE[p.act.phase]} ${p.act.left}f` : p.grounded ? '지상' : '공중';
    const extra = [
      p.stun > 0 && `경직 ${p.stun}`,
      p.iframe > 0 && `무적 ${p.iframe}`,
      p.hurt_iframe > 0 && `피격무적 ${p.hurt_iframe}`,
      p.respawn > 0 && `부활 ${p.respawn}`,
      p.buffered && `예약 ${p.buffered}`,
    ].filter(Boolean);
    const label = (str, x, y) => this.text(str, clamp(x, this.left + 130, this.right - 130), y, 14, '#e8fff8');
    label([state, ...extra].join(' · '), p.x, sy(p.y + 98));
    label(`x ${p.x.toFixed(0)} y ${p.y.toFixed(0)}  v ${p.vx.toFixed(0)}, ${p.vy.toFixed(0)}`, p.x, FLOOR + 40);
    const a = snap.boss.actor;
    const name = a.phase === 'idle' ? '' : `${this.boss.patterns[a.pattern]?.name ?? ''} `;
    const bossState = snap.boss.bound > 0 ? `바인드 ${snap.boss.bound}f` : `${name}${PHASE[a.phase]} ${a.left}f`;
    label(bossState, a.x, sy(this.boss.body.height + 56));
    this.text(`frame ${snap.frame}  화면 ${this.left.toFixed(0)}~${this.right.toFixed(0)}`, this.left + 12, VIEW_H - this.cam.y - 10, 13, '#9fc9b8', 'left');
  }
}
