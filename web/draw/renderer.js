// 월드 렌더러: 스냅샷을 읽어 그리기만 한다. 판정은 모두 sim_core에 있다.
// 이미지는 쓰지 않고, 모든 그림을 캔버스 도형으로 직접 만든다.
import { t, tn } from '../i18n/lang.js';
import { clamp, dropStills, easeOut, elbow, FLOOR, hash, makeCanvas, mix, rad, smooth, sy, TAU, VIEW_H } from './kit.js';
import { drawBossBind, drawTied, drawTiedBack, hangLift } from './bind.js';
import { bossFigure, bossGradients, SPIN_UP, spinTurn } from './boss.js';
import { prepareAttacks } from './attacks.js';
import {
  drawBarrier, drawBarrierBreak, drawFreed, drawGuarded, drawImmune, drawMissed, drawPassed, drawShield, drawShieldBack, drawSpirit, drawSpiritBack, drawSteel,
  spiritAlpha, FREED_LIFE, GUARD_GAP, GUARD_LIFE, prepareGuard,
} from './guard.js';
import { AFTER, drawAltar, drawHands, drawMist, drawProjectile, drawStrikes, drawThreads, drawZones, eachZone, hazardImages, trackHands, zonePath } from './hazards.js';
import { drawMinion } from './minions.js';
import { LOOKS, makeBlade, playerFigure, playerGradients } from './player.js';
import {
  activeBuffs, auraBlades, autoLife, drawAct, drawBlink, drawBuffsBack, drawBuffsFront, drawEmblem, drawFeathers, drawFields, drawSkill, drawSwords,
  floorSigil, hasEmblem, EMBLEM_LIFE, prepareSkills,
} from './skills.js';
import { drawAir, GROUND, LAYERS, paintVignette } from './stage.js';
import { drawSouls, soulSkull, takenSouls, trackSouls } from './souls.js';
import { asOne, drawReaper, drawReturn, drawVeil, reaperTime, rising } from './reaper.js';

/** 보이는 폭의 기본값. 캔버스의 비율이 다르면 높이는 그대로 두고 폭만 바꾼다. */
const VIEW_W = 1366;
/** 이보다 좁으면 공격과 실이 화면 밖에서 온다 */
const MIN_VIEW_W = 900;
/** 버튼이 전투 위에 얹힌 화면에서 바닥 위로 적어도 보이는 높이 */
const SKY = 540;
/** 그때 보이는 폭의 최솟값: 버튼이 양옆에 있을 때와 아래에 있을 때 */
const ROOM_VIEW_W = { side: 1100, below: 780 };
/** 손가락으로 쓰는 기기는 화소가 촘촘해 그대로 그리면 느리다 */
const TOUCH_PIXEL_RATIO = 2;
/** 배율이 높은 큰 화면에서 그리는 화소의 상한. 4K 노트북이 느려지지 않게 한다 */
const MOST_PIXELS = 4e6;
const FONT = `Pretendard, "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif`;

const ETHER = '#9fdcff';

// 보스 자세: 손 위치(hx, hy), 낫 자루 각도(a), 몸 기울기(lean). 오른쪽을 볼 때 기준.
const REST = { hx: 40, hy: -104, a: -80, lean: 0 };
const POSES = {
  forward_slash: [{ hx: -34, hy: -132, a: -165, lean: -9 }, { hx: 68, hy: -88, a: -20, lean: 13 }],
  downward_slash: [{ hx: 40, hy: -216, a: -152, lean: -13 }, { hx: 74, hy: -58, a: -36, lean: 18 }],
  bind_volley: [{ hx: 44, hy: -150, a: -100, lean: -5 }, { hx: 62, hy: -138, a: -55, lean: 7 }],
  bind_swing: [{ hx: -44, hy: -108, a: -190, lean: -12 }, { hx: 74, hy: -96, a: -14, lean: 14 }],
  wave: [{ hx: 47, hy: -178, a: -92, lean: -6 }, { hx: 44, hy: -66, a: -84, lean: 9 }],
  spinning_slash: [{ hx: -30, hy: -100, a: -200, lean: -8 }, { hx: 6, hy: -98, a: -80, lean: 0 }],
  cast: [{ hx: 47, hy: -180, a: -92, lean: -4 }, { hx: 50, hy: -186, a: -80, lean: -7 }],
};
const poseFor = (id) =>
  POSES[id] ?? (/wave/.test(id) ? POSES.wave : /summon|teleport/.test(id) ? POSES.cast : POSES.forward_slash);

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

/** 한꺼번에 튀는 타격 불꽃의 수와, 같은 스킬의 불꽃 사이 간격(프레임) */
const MAX_SPARKS = 10;
const SPARK_GAP = 7;
/** 보스가 맞아서 번쩍이는 간격. 연타에도 늘 켜져 있지 않게 한다 */
const FLINCH_GAP = 16;
/** 이보다 긴 경직은 밀려난 것이 아니라 묶인 것으로 그린다 (프레임) */
const TIED_FRAMES = 60;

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
    /** 전투 위에 얹힌 버튼이 차지한 폭과 높이(CSS px). 없으면 null */
    this.room = null;
    /** 위쪽에서 잘려 보이지 않는 높이, 카메라가 맵 밖으로 나갈 수 있는 거리 [왼쪽, 오른쪽] */
    this.crop = 0;
    /** 캐릭터의 발 위로 비워 두는 높이. 이보다 높이 뛰면 카메라가 올라간다 */
    this.over = 150;
    this.beyond = [0, 0];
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
      steel: makeGlow(190, 208, 240),
      smoke: makeGlow(14, 6, 18),
    };
    this.swordImg = prepareSkills(this.look);
    prepareAttacks();
    prepareGuard();
    this.bladeImg = this.plainBlade = makeBlade(this.look);
    this.auraBlades = auraBlades(this.plainBlade);
    Object.assign(this, hazardImages(this.ctx));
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
      ...bossGradients(lin),
      echo: lin(0, -110, 0, 0, '#5c6b2c', '#28331c', '#0c120b'),
      ...playerGradients(lin, this.look),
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
    this.souls = []; // 영혼베기에 베일 해골이 나온 때
    this.severed = 0; // 방금 베인 해골 수
    this.greens = null;
    this.skullSpot = null; // 위쪽 해골 표시(skullRow)의 자리
    this.freed = null; // 베이기 전에 되돌린 해골
    this.shift = null; // 초록 해골 수가 마지막으로 바뀐 때
    this.reaperFrom = null; // 낫을 들고 떠오른 자리와 방향
    this.guardFrom = -1e9; // 무적이 켜진 때
    this.revived = false; // 지금의 무적이 부활 때문인지
    this.guardedAt = -1e9; // 마지막으로 막은 때
    this.barrierFrom = this.shieldAt = -1e9; // 노빌리티를 켠 때와 보호막이 늘어난 때
    this.stanceFrom = this.steelHit = -1e9; // 바디 오브 스틸을 켠 때와 그동안 맞은 때
    this.cleansed = null; // 마지막으로 쓴 의지
    this.trail = []; // 플레이어가 지나온 자리
    this.graves = []; // 소환수마다 나온 자리와 때
    this.hands = []; // 손마다 마지막으로 실을 내리던 모습
    this.tied = null; // 묶이기 시작한 때와 길이
    this.tookOffAt = this.landedAt = this.flashAt = this.upAt = -1e9;
  }

  /** 화면에 보이는 월드 구간 */
  /** 위쪽 표시에서 빠져나와 있는 빨간 해골 수 */
  get takenSouls() { return takenSouls(this); }
  get left() { return this.cam.x; }
  get right() { return this.cam.x + this.viewW; }
  /** 화면 맨 위의 월드 y */
  get top() { return this.crop - this.cam.y; }

  /** 이 자리를 보여 줄 카메라의 x. 버튼이 있으면 그 사이의 가운데에 두고, 맵 끝에서는 버튼에 가리지 않게 더 나간다. */
  #lookAt(x) {
    const [l, r] = this.beyond;
    return clamp(x - (this.viewW + l - r) / 2, -l, Math.max(-l, this.arenaW - this.viewW + r));
  }

  /** 플레이어를 부드럽게 따라간다. 지난 프레임 수로만 계산해 배속과 무관하게 같은 화면이 나온다. */
  moveCamera(p, frames) {
    const x = this.#lookAt(p.x);
    const y = Math.max(0, p.y + this.over - FLOOR + this.crop); // 위로 벗어날 때만 올라간다
    const t = frames === null || Math.abs(x - this.cam.x) > 600 ? 1 : 1 - 0.86 ** frames;
    this.cam.x = mix(this.cam.x, x, t);
    this.cam.y = mix(this.cam.y, y, t);
  }

  /** 그림의 크기와 화소 배율: [폭, 높이, 배율] */
  pixels() {
    const c = this.canvas;
    const limit = matchMedia('(pointer: coarse)').matches ? TOUCH_PIXEL_RATIO : Infinity;
    const most = Math.max(1, Math.sqrt(MOST_PIXELS / (c.clientWidth * c.clientHeight || 1)));
    const dpr = Math.min(window.devicePixelRatio || 1, limit, most);
    return [Math.max(1, Math.round((c.clientWidth || VIEW_W) * dpr)), Math.max(1, Math.round((c.clientHeight || VIEW_H) * dpr)), dpr];
  }

  resize() {
    const c = this.canvas;
    const [w, h, dpr] = this.pixels();
    const { room } = this;
    const key = `${w}x${h} ${room ? Object.values(room) : ''}`;
    if (key === this.size) return;
    this.size = key;
    dropStills(this);
    this.skullSpot = null;
    c.width = w;
    c.height = h;
    const fit = (w / h) * VIEW_H;
    // 반올림 때문에 1~2px 다른 것은 기본 비율로 본다
    const viewW = Math.abs(fit - VIEW_W) < 4 ? VIEW_W : clamp(fit, MIN_VIEW_W, Math.max(MIN_VIEW_W, this.arenaW));
    // 멈춰 있을 때 화면을 돌려도 보던 곳이 가운데에 남게 한다
    const center = this.cam.x + (this.viewW + this.beyond[0] - this.beyond[1]) / 2;
    if (room) {
      const bottom = room.bottom * dpr;
      this.k = Math.min((h - bottom) / SKY, w / ROOM_VIEW_W[room.wide ? 'side' : 'below']);
      this.viewW = w / this.k;
      this.ox = 0;
      this.oy = Math.min(h - bottom, room.top * dpr + FLOOR * this.k) - FLOOR * this.k;
      const [l, r] = [room.left, room.right].map((v) => (v * dpr) / this.k);
      const spare = Math.max(0, this.viewW - this.arenaW - l - r) / 2; // 맵보다 넓게 보이면 맵을 가운데에 둔다
      this.beyond = [l + spare, r + spare];
    } else {
      this.viewW = viewW;
      this.k = Math.min(w / viewW, h / VIEW_H);
      this.ox = (w - viewW * this.k) / 2;
      this.oy = (h - VIEW_H * this.k) / 2;
      this.beyond = [0, 0];
    }
    this.crop = room ? Math.max(0, -this.oy / this.k) : 0;
    this.over = room ? Math.max(150, 90 + (room.hud * dpr - Math.max(0, this.oy)) / this.k) : 150;
    this.cam.x = this.#lookAt(center);
    const [before, after] = this.beyond;
    this.layers = LAYERS.map(({ paint, speed, vertical }) => {
      const width = this.viewW + Math.max(0, this.arenaW + before + after - this.viewW) * speed;
      const img = makeCanvas(width * this.k, VIEW_H * this.k);
      const b = img.getContext('2d');
      b.scale(this.k, this.k);
      paint(b, width, before, after);
      return { img, speed, vertical };
    });
    this.vignette = makeCanvas(this.viewW * this.k, VIEW_H * this.k);
    const v = this.vignette.getContext('2d');
    v.scale(this.k, this.k);
    paintVignette(v, this.viewW);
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
    const top = Math.max(0, oy);
    ctx.rect(ox, top, Math.ceil(this.viewW * this.k), this.room ? this.canvas.height - top : Math.ceil(VIEW_H * this.k));
    ctx.clip();
    // 정수 픽셀로만 움직여 배경이 흐려지거나 떨리지 않게 한다
    const shift = (v) => Math.round(v * this.k);
    for (const l of this.layers) {
      ctx.drawImage(l.img, ox - shift((this.cam.x + this.beyond[0]) * l.speed), oy + shift(this.cam.y * l.vertical));
    }
    if (this.room) { // 바닥 그림의 아래는 버튼이 놓이는 어두운 땅이다
      ctx.fillStyle = GROUND;
      ctx.fillRect(0, oy + shift(VIEW_H + this.cam.y) - 1, this.canvas.width, this.canvas.height);
    }
    ctx.drawImage(this.vignette, ox, top);
    this.worldX = ox - shift(this.cam.x);
    this.worldY = oy + shift(this.cam.y);
    this.toWorld();

    const gim = snap.gimmick ?? {};
    drawVeil(this, this.reaper);
    drawAir(this);
    drawHands(this);
    drawReaper(this, this.reaper, this.reaperFrom ?? snap.boss.actor); // 피해야 할 것을 하나도 가리지 않게 먼저 그린다
    drawSouls(this, this.reaper, snap.player, this.reaperFrom ?? snap.boss.actor);
    if (gim.altar) drawAltar(this, gim.altar);
    drawFields(this, snap);
    drawStrikes(this, snap, false);
    snap.minions?.forEach((m, i) => m && drawMinion(this, m, this.graves[i]));
    this.drawBoss(snap.boss);
    drawStrikes(this, snap, true);
    this.drawEffects('back');
    this.drawEffects('skill');
    this.drawSparks();
    drawAct(this, snap.player);
    drawSwords(this, snap);
    for (const m of snap.mists ?? []) if (m) drawMist(this, m);
    drawZones(this, snap);
    this.drawPlayer(snap.player);
    this.drawEffects('block'); // 실과 떨어지는 조각은 가리지 않는다
    drawThreads(this, gim);
    for (const p of snap.projectiles ?? []) if (p) drawProjectile(this, p);
    this.drawEffects('top');
    this.drawPopups();
    this.drawEdgeArrows(snap);
    if (debug) this.drawDebug(snap, boxes);
    ctx.restore();
  }

  /** 월드 좌표로 그리는 변환으로 되돌린다. */
  toWorld() {
    this.ctx.setTransform(this.k, 0, 0, this.k, this.worldX, this.worldY);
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

    const wasRevived = this.revived && p.iframe === 0;
    trackHands(this, gim);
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
        if (m && old?.kind !== m.kind) this.graves[i] = { x: m.actor.x, f: this.f };
        // 다른 자리로 순간이동하면 있던 자리에 붉은 기둥을 남긴다
        if (m && old?.kind === m.kind && Math.abs(m.actor.x - old.actor.x) > 60 && m.actor.phase === 'telegraph') {
          this.addFx('pillar', 18, { x: old.actor.x, glow: 'red', color: '#ff9a8a', w: 40 });
        }
        if (m && old && old.kind === m.kind && old.hp - m.hp > 1e-6) {
          const h = this.boss.minions[m.kind]?.body.height ?? 100;
          this.addDamage(`m${i}`, old.hp - m.hp, m.actor.x, h, '#d6e8a0');
          this.addSpark(`m${i}`, m.actor.x, h * 0.5, p, old.hp - m.hp);
        }
      });
    }

    // 무적이 끝나는 순간에 막은 것도 무엇으로 막았는지 알 수 있게 바뀌기 전의 값을 쓴다
    let revived = this.revived || wasRevived;
    let cut = null;
    for (const e of events) {
      switch (e?.type) {
        case 'auto_cast':
          this.addAuto(this.cls.skills[e.skill]?.id, p);
          break;
        case 'skill_started': {
          const def = this.cls.skills[e.skill];
          // 남은 부활 무적이 더 길어 시간이 늘지 않아도 무적기의 모습으로 바꾼다
          if (revived && p.respawn === 0 && def?.effects?.some((q) => q.type === 'iframe')) {
            this.revived = revived = false;
            this.guardFrom = this.f;
          }
          this.startSkill(def, p, prev?.player);
          // 시전 동작 없이 나가는 스킬은 drawAct가 그리지 못한다
          if (def?.hitbox && p.act?.skill !== e.skill) {
            this.addFx('auto', 24, { skill: def.id, x: p.x, y: p.y, dir: p.facing });
          }
          break;
        }
        case 'player_hit':
          if (e.damage > 0) this.addPopup('hp', `-${Math.round(e.damage * 100)}%`, p.x, p.y + 80, '#ff7468', 24);
          this.addFx('burst', 18, { x: p.x, y: p.y + 36, glow: 'red', r: 80 });
          if (p.stance_left > 0) this.steelHit = this.f;
          break;
        case 'hit_blocked':
          if (p.respawn > 0) break; // 쓰러져 있는 동안
          // 닿아 있는 동안 계속 오므로 새로 막은 것만 띄운다
          if (this.f - this.guardedAt > GUARD_GAP) {
            const side = Math.abs(e.x - p.x) < 4 ? p.facing : e.x - p.x;
            const hit = { p, x: p.x, y: sy(p.y) - 36, dir: side < 0 ? -1 : 1 };
            for (const type of revived ? ['passed', 'missed'] : ['guard']) this.addFx(type, GUARD_LIFE, hit);
          }
          this.guardedAt = this.f;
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
    trackSouls(this, reaperTime(snap, this.boss.gimmick), gim, cut);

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
    if (p.respawn > 0) this.revived = true;
    else if (p.iframe === 0 || p.iframe > old.iframe) this.revived = false; // 부활 무적 중에 무적기를 썼을 때
    if (p.iframe > old.iframe || (old.respawn > 0 && p.respawn === 0)) this.guardFrom = this.f;
    this.trail.push({ x: p.x, y: p.y, f: this.f });
    if (this.trail.length > 12) this.trail.shift();
    if (p.stance_left > old.stance_left) this.stanceFrom = this.f;
    if (p.barrier_left > old.barrier_left) this.barrierFrom = this.f;
    if (p.shield > old.shield) this.shieldAt = this.f;
    else if (old.shield > 0 && p.shield === 0) this.addFx('unshield', 24, { x: p.x, y: sy(p.y + 36) });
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

  addAuto(skill, p) {
    const [life, active] = autoLife(skill);
    // 크리에이션은 남은 에테르만큼 검이 나간다
    this.addFx('auto', life, { skill, active, x: p.x, y: p.y, dir: p.facing, n: 2 * clamp(Math.floor(p.resource / 100), 1, 3) });
  }

  /** 켜는 순간이나 자리를 옮기는 순간에만 보이는 효과 */
  startSkill(def, p, old) {
    if (!def || !old) return;
    if (hasEmblem(def.id)) {
      // 아직 떠 있는 문장이 쓰지 않는 가장 가운데 자리에 놓는다
      const used = this.fx.filter((e) => e.type === 'emblem').map((e) => e.slot);
      let slot = 0;
      while (used.includes(slot)) slot++;
      this.addFx('emblem', EMBLEM_LIFE, { skill: def.id, slot });
    }
    const effect = (type) => def.effects?.find((e) => e.type === type);
    if (effect('blink') && p.float_left === 0) this.addFx('blink', 30, { p: old, x0: old.x, y0: old.y, x: p.x, y: p.y });
    if (effect('teleport')) {
      this.addFx('feather', 40, { p: old, x0: old.x, y0: old.y, x: p.x, y: p.y });
      this.trail = []; // 지나오지 않은 길에 잔상이 남지 않게 한다
      if (p.grounded) this.landedAt = this.f; // 무릎을 굽히며 나타난다
    }
    if (effect('cleanse')) {
      this.cleansed = { id: def.id, f: this.f };
      this.addFx('freed', FREED_LIFE, { skill: def.id, x: p.x, y: sy(p.y + 36), tied: old.stun > 0 });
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
    eachZone(this, snap, (z, style) => {
      if (z.frames_to_hit === 0 && !style.touch) now.push({ z, style });
    });
    for (const old of this.lastZones) {
      const still = now.some((n) => Math.abs(n.z.x_min - old.z.x_min) < 60 && n.style.key === old.style.key);
      if (!still) this.fading.push({ ...old, born: this.f });
    }
    this.lastZones = now;
    this.fading = this.fading.filter((e) => this.f - e.born < AFTER);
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

  // ── 위험 요소 ──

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
    if (pat?.id === 'spinning_slash' && actor.phase !== 'idle') {
      const { phase, left } = actor;
      const t = phase === 'telegraph' ? -left : phase === 'active' ? pat.active - left : pat.active + pat.recovery - left;
      const spin = spinTurn(t, pat.active);
      if (spin) return { hx: 0, hy: -104, a: 0, lean: 0, swing: 0, spin };
    }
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
    // 벤 자세로 잠깐 멈췄다가 돌아온다. 회전 베기는 회전이 다 멈춘 뒤부터다
    const hold = pat.id === 'spinning_slash' ? SPIN_UP : Math.min(12, pat.recovery * 0.3);
    const t = smooth(clamp((done - hold) / Math.max(1, pat.recovery - hold)));
    const end = { ...strike, a: strike.a > 90 ? strike.a - 360 : strike.a };
    return { ...blend(end, REST, t), swing: clamp(1 - done / 10), from: wind.a, to: strike.a };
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
      if (phase === 'active') alpha = 0.12;
      if (phase === 'recovery') alpha = clamp((pat.recovery - actor.left) / 14, 0.12, 1);
      if (phase !== 'idle' && alpha < 1) {
        for (let k = 0; k < 9; k++) {
          const y = 20 + ((hash(k) * 200 + f * 3) % 210);
          this.drawGlow('purple', actor.x + (hash(k + 4) - 0.5) * 150, sy(y), 26, 0.7 * (1 - alpha));
        }
        this.ellipse(actor.x, FLOOR + 3, 105, 13, '#d08bff', 4, 1 - alpha * 0.6);
      }
    }
    // 영혼베기 때는 그림자가 되어 떠오르고, 끝나면 연기 속에서 돌아온다
    alpha *= drawReturn(this, b);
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
    ctx.rotate(rad(pose.lean) * 0.5);
    const charging = phase === 'telegraph' && !bound;
    // 예고 중에는 노란 눈과 낫이 묻히지 않게 번쩍임을 줄인다
    const flinch = clamp(1 - (f - this.flinchAt) / 7) * (charging ? 0.35 : 1);
    const figure = () => bossFigure(this, { ...pose, flinch }, time, charging, bound);
    // 흐릴 때는 한 장으로 합쳐 얹어, 겹친 옷과 머리카락이 서로 비치지 않게 한다
    if (alpha < 1) asOne(this, figure, alpha);
    else figure();
    ctx.restore();
    ctx.globalAlpha = 1;

    if (bound) drawBossBind(this, actor.x, b.bound);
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

  // ── 플레이어 ──

  drawPlayer(p) {
    const { ctx, f } = this;
    const armed = p.buffs?.some((b) => b && this.cls.skills[b.key]?.id === 'aura_weapon');
    this.bladeImg = armed ? this.auraBlades[Math.floor(f / 5) % 3] : this.plainBlade;
    const y = sy(p.y) - hangLift(this, p);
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
      for (let k = 3; k > 0; k--) playerFigure(this, p, p.x - Math.sign(p.dash_vx || p.facing) * k * 24, y, 0.34 - k * 0.08);
    } else if (!p.grounded && (flash < 20 || up < 24)) {
      // 지나온 자리에 잔상과 빛의 꼬리를 남긴다
      const fade = 1 - (flash < 20 ? flash / 20 : up / 24);
      const path = this.trail.filter((q) => q.f >= Math.max(this.flashAt, this.upAt) - 1);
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
        const at = path.findLast((q) => q.f <= f - back);
        if (at) playerFigure(this, p, at.x, sy(at.y), (0.4 - back * 0.03) * fade);
      }
      ctx.globalAlpha = 1;
    }
    const blink = p.hurt_iframe > 0 && p.iframe === 0 && Math.floor(f / 4) % 2 === 0;
    const spirit = this.revived && p.iframe > 0;
    if (spirit) drawSpiritBack(this, p, y);
    else if (p.iframe > 0) drawShieldBack(this, p, y);
    if (this.tied) drawTiedBack(this, p, y);
    const on = activeBuffs(this, p);
    drawBuffsBack(this, p, y, on);
    if (p.cleanse_left > 0 && this.cleansed?.id === 'lef_will') drawImmune(this, p, y); // 날개는 등 뒤에 있다
    playerFigure(this, p, p.x, y, spirit ? spiritAlpha(this) : blink ? 0.5 : 1);

    if (p.float_left > 0) {
      // 발밑의 부유 고리
      const bob = Math.sin(f * 0.12) * 2;
      this.drawGlow('ether', p.x, y + 2 + bob, 34, 0.5);
      this.ellipse(p.x, y + 4 + bob, 30, 7, '#a8e4ff', 3, 0.7);
      floorSigil(this, 'ether', p.x, y + 5 + bob, 46, f * 0.03, 0.8, 0.22);
      for (const [k, dx] of [-26, -9, 9, 26].entries()) {
        const u = (f * 0.03 + k * 0.27) % 1;
        this.streak(p.x + dx, y + 8 + u * 22, p.x + dx, y + 20 + u * 26, 1.8, 0.7 * (1 - u), ETHER);
      }
    }
    if (p.hp_lock > 0 && p.respawn === 0) {
      // 제단을 해제한 뒤 HP가 깎이지 않는 동안. 끝나기 1초 전부터 깜빡인다
      const a = p.hp_lock < 60 ? 0.35 + 0.35 * Math.sin(f * 0.5) : 0.7;
      this.drawGlow('green', p.x, y - 36, 62, a * 0.7);
      this.ellipse(p.x, y - 36, 42, 52, '#8dffb0', 2.5, a);
    }
    if (p.barrier_left > 0) drawBarrier(this, p, y);
    if (p.stance_left > 0) drawSteel(this, p, y);
    if (p.cleanse_left > 0 && this.cleansed && this.cleansed.id !== 'lef_will') drawImmune(this, p, y);
    drawBuffsFront(this, p, y, on);
    if (p.iframe > 0) {
      if (this.revived) drawSpirit(this, p, y);
      else drawShield(this, p, y);
    } else if (p.reduction_left > 0) {
      this.ellipse(p.x, y - 36, 38, 48, ETHER, 2.5, 0.7);
    }
    if (this.tied) {
      drawTied(this, p, y);
    } else if (p.stun > 0 && !p.fallen) {
      for (let k = 0; k < 3; k++) {
        const a = f * 0.12 + (k / 3) * TAU;
        const sx = p.x + Math.cos(a) * 24;
        const yy = y - 88 + Math.sin(a) * 6;
        this.streak(sx - 8, yy, sx + 8, yy, 2.5, 1, '#ffe45e');
        this.streak(sx, yy - 8, sx, yy + 8, 2.5, 1, '#ffe45e');
      }
    }
  }

  drawDead(p, y) {
    const { ctx, f } = this;
    const total = this.boss.respawn?.frames || 120;
    ctx.save();
    ctx.translate(p.x, FLOOR);
    ctx.rotate(-Math.PI / 2);
    ctx.translate(14, 30);
    playerFigure(this, { ...p, vx: 0, vy: 0, grounded: true, stun: 0, act: null, crouching: false, facing: 1 }, 0, 0, 0.6);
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
    const layers = { auto: 'skill', flash: 'skill', up: 'skill', dust: 'skill', pillar: 'skill', sigil: 'back', chains: 'skill', passed: 'back', missed: 'block', guard: 'block', blink: 'skill', feather: 'skill', freed: 'skill', emblem: 'skill', unshield: 'block' };
    for (const e of this.fx) {
      if ((layers[e.type] ?? 'top') !== layer) continue;
      const t = clamp((f - e.born) / e.life);
      switch (e.type) {
        case 'auto': {
          const def = this.cls.skills.find((s) => s.id === e.skill);
          if (def?.hitbox) drawSkill(this, def.id, def.hitbox, f - e.born, e.active ?? 5, e.x, e.y, e.dir, e.n);
          break;
        }
        case 'emblem':
          drawEmblem(this, e, f - e.born, this.prev.player);
          break;
        case 'blink':
          playerFigure(this, e.p, e.x0, sy(e.y0), 0.55 * clamp(1 - t * 1.6));
          drawBlink(this, e, f - e.born);
          break;
        case 'feather':
          playerFigure(this, e.p, e.x0, sy(e.y0), 0.6 * clamp(1 - t * 3.2));
          drawFeathers(this, e, f - e.born);
          break;
        case 'freed':
          drawFreed(this, e, f - e.born);
          break;
        case 'unshield':
          drawBarrierBreak(this, e, f - e.born);
          break;
        case 'burst':
          this.drawGlow(e.glow, e.x, sy(e.y), e.r * (0.5 + t * 0.5), 0.9 * (1 - t));
          break;
        case 'ring': {
          const color = { gold: '#ffe08a', green: '#7dffa0', purple: '#d08bff', ether: ETHER }[e.glow];
          this.drawGlow(e.glow, e.x, sy(e.y), e.r * 0.7, 0.6 * (1 - t));
          this.ellipse(e.x, sy(e.y), e.r * easeOut(t), e.r * easeOut(t) * 0.5, color, 6 * (1 - t) + 1, 1 - t);
          break;
        }
        case 'passed':
          drawPassed(this, e, this.f - e.born);
          break;
        case 'missed':
          drawMissed(this, e, this.f - e.born);
          break;
        case 'guard':
          drawGuarded(this, e, this.f - e.born);
          break;
        case 'skull':
          soulSkull(this, e.x, sy(e.y + 40 * easeOut(t)), 40 * mix(1.5, 1, easeOut(clamp(t * 6))), 1 - t * t, { eye: 1 - t, open: 0.4 });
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
      }
    }
    ctx.globalAlpha = 1;
  }

  /** 제단이 생기거나 정화될 때 솟는 빛기둥 */
  drawPillar({ x, glow, color, w }, t) {
    const { ctx } = this;
    const a = Math.sin(Math.min(1, t * 3) * Math.PI * 0.5) * (1 - t);
    const { top } = this;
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
      const x = q.size ? q.x : clamp(q.x, this.left + 150, this.right - 150) + col * 8;
      const y = sy(q.y + 26 + Math.floor(q.lane / 2) * 34) - easeOut(t) * 22;
      ctx.globalAlpha = clamp((1 - t) * 2.5);
      // 큰 수도 옆 열과 겹치지 않게 가운데에서 바깥으로 쓴다
      const align = q.size ? 'center' : col < 0 ? 'right' : 'left';
      this.text(q.text, clamp(x, this.left + 40, this.right - 40), Math.max(this.top + 110, y), Math.round(size * pop), q.color, align, 900);
    }
    ctx.globalAlpha = 1;
  }

  /** 화면 밖의 보스와 제단이 어느 쪽에 있는지 가장자리에 알린다. */
  drawEdgeArrows(snap) {
    const half = this.boss.body.width / 2;
    if (!snap.boss.away) this.edgeArrow(snap.boss.actor.x, half, sy(150), '#ff5a6a', this.boss.name ? tn(this.boss.name) : t('보스'));
    const altar = snap.gimmick?.altar;
    if (altar) this.edgeArrow(altar.x, 40, sy(60), '#ffe08a', t('제단'), true);
  }

  edgeArrow(x, half, y, color, label, clear = false) {
    const { ctx, f } = this;
    const [l, r] = [this.left + this.beyond[0], this.right - this.beyond[1]]; // 버튼 사이의 보이는 자리
    const [from, to] = clear ? [l, r] : [this.left, this.right];
    const dir = x + half < from ? -1 : x - half > to ? 1 : 0;
    if (!dir) return;
    const tip = (dir < 0 ? l + 16 : r - 16) + dir * Math.sin(f * 0.12) * 4;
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
    const away = Math.round((dir < 0 ? from - x : x - to) / 10) * 10;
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
    box(boxes?.skill, '#ffe45e', t('스킬 판정'));
    box(boxes?.boss, '#ff6fae');
    for (const m of boxes?.minions ?? []) box(m, '#ff9d5c');
    box(boxes?.player, '#6fffe0');

    for (const z of snap.zones ?? []) {
      if (!z) continue;
      ctx.strokeStyle = z.frames_to_hit ? '#ffd27a' : '#ff2020';
      ctx.lineWidth = 1.5;
      zonePath(this, z);
      ctx.stroke();
      const x = clamp((z.x_min + z.x_max) / 2, this.left + 60, this.right - 60);
      this.text(z.frames_to_hit ? `${z.frames_to_hit}f` : t('판정'), x, FLOOR - 8, 15, '#ffffff');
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
    const PHASE = { startup: t('선딜'), active: t('판정'), recovery: t('후딜'), telegraph: t('예고'), idle: t('대기') };
    const state = skill ? `${tn(skill.name)} ${PHASE[p.act.phase]} ${p.act.left}f` : p.grounded ? t('지상') : t('공중');
    const extra = [
      p.stun > 0 && t('경직 {0}', p.stun),
      p.iframe > 0 && t('무적 {0}', p.iframe),
      p.hurt_iframe > 0 && t('피격무적 {0}', p.hurt_iframe),
      p.respawn > 0 && t('부활 {0}', p.respawn),
      p.buffered && t('예약 {0}', p.buffered),
    ].filter(Boolean);
    const label = (str, x, y) => this.text(str, clamp(x, this.left + 130, this.right - 130), y, 14, '#e8fff8');
    label([state, ...extra].join(' · '), p.x, sy(p.y + 98));
    label(`x ${p.x.toFixed(0)} y ${p.y.toFixed(0)}  v ${p.vx.toFixed(0)}, ${p.vy.toFixed(0)}`, p.x, FLOOR + 40);
    const a = snap.boss.actor;
    const name = a.phase === 'idle' ? '' : `${tn(this.boss.patterns[a.pattern]?.name ?? '')} `;
    const bossState = snap.boss.bound > 0 ? t('바인드 {0}f', snap.boss.bound) : `${name}${PHASE[a.phase]} ${a.left}f`;
    label(bossState, a.x, sy(this.boss.body.height + 56));
    this.text(t('frame {0}  화면 {1}~{2}', snap.frame, this.left.toFixed(0), this.right.toFixed(0)), this.left + 12, VIEW_H - this.cam.y - 10, 13, '#9fc9b8', 'left');
  }
}
