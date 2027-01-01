// 소환수: 탐욕의 잔영, 그리고 무덤에서 되살아난 스우와 데미안.
import { clamp, easeOut, FLOOR, hash, mix, smooth, sy, TAU } from './kit.js';
import { asOne } from './reaper.js';
import { sprite } from './skills.js';
import { emerged, GRAVE_END, graveBack, graveFront, RISEN, SINK } from './grave.js';

/** 강하: 예고 동안 떠 있는 높이와, 떨어지기 시작하는 때(판정까지 남은 프레임) */
const DIVE_HIGH = 350;
const DIVE_FALL = 11;

/** 땅에서 떠 있는 높이. 판정이 시작되는 프레임에 땅에 닿는다. */
function diveHeight(pat, phase, left) {
  if (pat?.id !== 'dive' || phase !== 'telegraph') return 0;
  if (left >= DIVE_FALL) return DIVE_HIGH + Math.sin(left * 0.2) * 5;
  return DIVE_HIGH * (1 - ((DIVE_FALL - left) / DIVE_FALL) ** 2.4);
}

/** 노리는 자리에 드리우는 빛과, 떨어질 때 뒤로 길게 남는 꼬리 */
function diveTrail(r, x, high, pat, left) {
  const { ctx } = r;
  const p = 1 - left / pat.telegraph;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 0.12 + 0.3 * p;
  const w = 26 + 40 * p;
  ctx.drawImage(sprite('beam', 'blood'), 0, 70, 128, 58, x - w / 2, FLOOR - high, w, high);
  if (left < DIVE_FALL) {
    const len = 120 + (DIVE_FALL - left) * 26;
    for (const [dx, k, a] of [[0, 1, 0.95], [-30, 0.6, 0.6], [30, 0.6, 0.6], [-14, 0.8, 0.7], [16, 0.75, 0.7]]) {
      ctx.save();
      ctx.translate(x + dx, FLOOR - high - 40);
      ctx.rotate(Math.PI / 2);
      ctx.globalAlpha = a;
      ctx.drawImage(sprite('cut', 'blood'), 0, 0, 380, 64, -len * k, -20 * k, len * k + 40, 40 * k);
      ctx.restore();
    }
  }
  ctx.restore();
  r.drawGlow('red', x, FLOOR - high - 60, 90, 0.35 + 0.45 * p);
}

/** 한 걸음 주기에 나아가는 거리와, 멈추는 거리 앞에서 선 자세로 바뀌는 구간 */
const STRIDE = 60;
const SETTLE = 14;

/** 걷는 자세가 섞이는 정도 0..1. 쉬는 동안 플레이어가 멈추는 거리보다 멀면 걷는다. */
function walking(r, m, def, age, grave) {
  const { x, phase, pattern, left, waited = 99 } = m.actor;
  const target = r.prev?.player?.x ?? x;
  const far = clamp((Math.abs(target - x) - def.approach_distance) / SETTLE);
  if (phase === 'telegraph') return far * clamp(1 - (def.patterns[pattern].telegraph - left) / 8);
  if (phase !== 'idle') return 0;
  // 무덤에서 나온 직후에는 멈춰 있어도 몸이 밀린 거리를 따라잡는다
  const chase = age < RISEN + 20 ? clamp(Math.abs(x - grave.x) / 20) * clamp(Math.min(age - RISEN + 12, RISEN + 20 - age) / 6) : 0;
  return Math.max(far * clamp(waited / 6), chase);
}

/** 땅속으로 돌아간 정도 0..1. 공격하는 동안에는 가라앉지 않는다. */
function sinking(m, def, pat) {
  if (!def.lifetime) return 0;
  const { phase, left } = m.actor;
  if (phase === 'active') return 0;
  if (phase === 'telegraph') {
    // 가라앉다가 공격을 시작하면 다시 올라온다
    const past = pat.telegraph - left;
    return pat.teleport === 'telegraph' ? 0 : clamp(1 - (m.life + past) / SINK) * clamp(1 - past / 8);
  }
  const from = phase === 'recovery' ? Math.min(SINK, m.life + pat.recovery - left) : SINK;
  return clamp(1 - m.life / Math.max(1, from)) * clamp(from / 20);
}

/** 순간이동할 때 흐려졌다가 새 자리에서 나타나는 투명도 */
function blink(pat, phase, left) {
  if (pat?.teleport !== 'active') return 1;
  if (phase === 'telegraph') return clamp(left / 12, 0.12, 1);
  if (phase === 'active') return 0.12;
  return phase === 'recovery' ? clamp((pat.recovery - left) / 10, 0.12, 1) : 1;
}

/** grave: 소환된 자리와 프레임 { x, f }. 없으면 이미 나와 있는 것으로 그린다. */
export function drawMinion(r, m, grave) {
  const def = r.boss.minions[m.kind];
  if (!def) return;
  const { ctx, f } = r;
  const { facing, phase, pattern, left } = m.actor;
  const age = grave ? f - grave.f : Infinity;
  const out = m.downed > 0 || phase !== 'idle' ? 1 : emerged(age);
  // 나오는 동안에는 무덤 자리에 있다가 걸어온 곳을 따라잡는다
  const x = out < 1 || age < RISEN + 20 ? mix(grave.x, m.actor.x, phase === 'idle' ? smooth(clamp((age - RISEN + 12) / 32)) : 1) : m.actor.x;
  const pat = def.patterns[pattern];
  const sink = sinking(m, def, pat);
  const fade = def.lifetime ? clamp(m.life / 10) : 1;
  const under = Math.max(1 - out, smooth(sink));
  const { width: w, height: h } = def.body;
  // 자세 하나로 표현: -1 뒤로 당김, 1 앞으로 뻗음
  let reach = Math.sin(f * 0.06) * 0.1;
  if (phase === 'telegraph') reach = -easeOut(clamp(1 - left / Math.max(1, pat?.telegraph)));
  if (phase === 'active') reach = mix(-1, 1, easeOut(clamp((pat.active - left + 1) / 4)));
  if (phase === 'recovery') reach = clamp(left / Math.max(1, pat?.recovery));
  // 땅속으로 돌아가기 직전에는 몸이 떨린다
  const shake = (def.lifetime && m.life < 90) || out < 1 ? Math.sin(f * 1.7) * 1.6 : 0;
  if (age < GRAVE_END) graveBack(r, grave.x, age, def.id);
  if (sink > 0) graveBack(r, x, f % 600, def.id, Math.min(1, sink * 2.4), fade);

  const high = diveHeight(pat, phase, left);
  const plunge = pat?.id === 'dive' && phase !== 'idle' ? (phase === 'recovery' ? smooth(clamp((left - 6) / 16)) : 1) : 0;
  if (high > 0) diveTrail(r, x, high, pat, left);
  const seen = blink(pat, phase, left);
  ctx.globalAlpha = fade * seen;
  ctx.fillStyle = 'rgba(0,0,0,.4)';
  ctx.beginPath();
  ctx.ellipse(x, FLOOR + 4, w * 0.55 * (1 - high / 560), 7, 0, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;
  const figure = () => {
    const c = r.ctx;
    c.save();
    if (under > 0) {
      c.beginPath();
      c.rect(x - 200, FLOOR - 300, 400, 300);
      c.clip();
    }
    c.translate(x + shake, FLOOR + under * (h + 34) - high);
    c.rotate(under * 0.12);
    c.scale(((facing < 0 ? -1 : 1) * w) / 90, h / 110);
    if (m.downed > 0) downedFigure(r, m, def);
    else if (/lotus/.test(def.id)) lotusFigure(r, reach);
    else if (/damien/.test(def.id)) {
      // 다리는 지금 자리에서 바로 정해져, 디딘 발이 땅에서 밀리지 않는다
      const walk = { at: ((facing < 0 ? -1 : 1) * x) / STRIDE, half: ((STRIDE / 4) * 90) / w, amount: walking(r, m, def, age, grave) };
      damienFigure(r, plunge > 0 ? 0 : reach, plunge, high, walk);
    } else echoFigure(r, reach, phase === 'telegraph');
    c.restore();
  };
  // 하늘로 옮겨 간 직후에는 어둠에서 떠오르듯 나타난다
  const alpha = fade * seen * (high > 0 ? clamp((pat.telegraph - left + 2) / 9) : 1);
  if (alpha < 1) asOne(r, figure, alpha);
  else figure();
  if (seen < 1) r.drawGlow('purple', x, FLOOR - 55, 70, 0.6 * (1 - seen) * fade);
  ctx.globalAlpha = 1;
  if (age < GRAVE_END) graveFront(r, grave.x, age);
  if (sink > 0) graveFront(r, x, 60 + sink * 40, Math.min(1, sink * 2.4), fade);

  if (m.downed > 0) {
    if (m.revives > 0) r.bar(x, sy(h * 0.5 + 18), 64, 5, 1 - m.downed / Math.max(1, def.downed_frames), '#c98bff');
  } else if (def.hp && out >= 1) {
    r.bar(x, sy(h + 16), 70, 5, m.hp / def.hp, '#c6e84a');
  }
}

// ── 붓 ──

const arts = new WeakMap();

/** 움직이지 않는 윤곽과 그라데이션은 렌더러마다 한 번만 만든다. */
function art(r) {
  let a = arts.get(r);
  if (!a) arts.set(r, (a = { ...paints(r.ctx), ...shapes() }));
  return a;
}

const fill = (ctx, path, style) => {
  ctx.fillStyle = style;
  ctx.fill(path);
};

const line = (ctx, path, style, w) => {
  ctx.strokeStyle = style;
  ctx.lineWidth = w;
  ctx.stroke(path);
};

/** 지금 투명도에 a를 곱해 그린다. 사라질 때 깜빡임이 빛에도 함께 걸린다. */
function faded(ctx, a, draw) {
  const old = ctx.globalAlpha;
  ctx.globalAlpha = old * clamp(a);
  draw();
  ctx.globalAlpha = old;
}

const glow = (r, name, x, y, rad, a) =>
  faded(r.ctx, a, () => r.ctx.drawImage(r.glow[name], x - rad, y - rad, rad * 2, rad * 2));

/** 끝으로 갈수록 가늘어지는 둥근 막대 */
function rod(ctx, x0, y0, x1, y1, w0, w1, color) {
  const a = Math.atan2(y1 - y0, x1 - x0) + Math.PI / 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x0, y0, w0 / 2, a, a + Math.PI);
  ctx.arc(x1, y1, w1 / 2, a + Math.PI, a + TAU);
  ctx.fill();
}

/** 어두운 몸통 위에 뒤쪽 위에서 드는 빛을 겹친 팔다리 */
function tube(ctx, x0, y0, x1, y1, w0, w1, dark, lit) {
  rod(ctx, x0, y0, x1, y1, w0, w1, dark);
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  const side = x1 > x0 ? 1 : -1;
  const nx = (side * (y1 - y0)) / l;
  const ny = (-side * (x1 - x0)) / l;
  rod(ctx, x0 + nx * w0 * 0.2, y0 + ny * w0 * 0.2, x1 + nx * w1 * 0.2, y1 + ny * w1 * 0.2, w0 * 0.42, w1 * 0.36, lit);
}

function dot(ctx, x, y, rad, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, TAU);
  ctx.fill();
}

/** 휘어진 발톱. bend가 양수면 아래로 굽는다. */
function claw(ctx, x, y, angle, len, w, bend, color) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const at = (u, v) => [x + c * u - s * v, y + s * u + c * v];
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(...at(0, -w / 2));
  ctx.quadraticCurveTo(...at(len * 0.6, -w * 0.9), ...at(len, bend));
  ctx.quadraticCurveTo(...at(len * 0.5, w * 0.5), ...at(0, w / 2));
  ctx.fill();
}

/** 팔다리의 뒤쪽 윤곽을 따라 드는 얇은 빛 */
function edge(ctx, x0, y0, x1, y1, w0, w1, color, w) {
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  const [nx, ny] = [(y0 - y1) / l / 2, (x1 - x0) / l / 2];
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x0 + nx * w0, y0 + ny * w0);
  ctx.lineTo(x1 + nx * w1, y1 + ny * w1);
  ctx.stroke();
}

const RIM_L = 'rgba(200,172,255,.6)';
const RIM_D = 'rgba(232,120,128,.65)';

/** 위에서 아래로 가늘어지며 물결치는 천 조각. rim을 주면 뒤쪽 가장자리에 빛이 든다. */
function shred(ctx, x, y, w, len, sway, color, rim) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y);
  ctx.bezierCurveTo(x - w * 0.7, y + len * 0.4, x + sway - w * 0.3, y + len * 0.6, x + sway, y + len);
  ctx.bezierCurveTo(x + sway + w * 0.2, y + len * 0.6, x + w * 0.7, y + len * 0.5, x + w / 2, y);
  ctx.fill();
  if (!rim) return;
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y);
  ctx.bezierCurveTo(x - w * 0.7, y + len * 0.4, x + sway - w * 0.3, y + len * 0.6, x + sway, y + len);
  ctx.stroke();
}

function paints(ctx) {
  const lin = (x0, y0, x1, y1, ...stops) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((c, i) => (Array.isArray(c) ? g.addColorStop(c[0], c[1]) : g.addColorStop(i / (stops.length - 1), c)));
    return g;
  };
  const rad = (x, y, d, ...stops) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, d);
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    return g;
  };
  return {
    robe: lin(0, -92, 0, 0, [0, '#5f6c30'], [0.35, '#3b4824'], [0.72, '#202b19'], [1, 'rgba(18,28,16,0)']),
    robeLit: rad(-38, -62, 34, 'rgba(206,222,110,.34)', 'rgba(150,170,70,.1)', 'rgba(120,140,60,0)'),
    robeDark: rad(26, -52, 44, 'rgba(6,10,6,.8)', 'rgba(8,12,8,.4)', 'rgba(8,12,8,0)'),
    lip: lin(-2, -98, 16, -58, '#949f50', '#5a6834', '#28351c'),
    shred: lin(0, -34, 0, 0, '#26321c', 'rgba(40,58,28,0)'),
    hood: lin(-34, -104, 18, -62, '#7f8d42', '#4f5d2b', '#26311a'),
    face: lin(0, -92, 0, -62, '#0b0f0a', '#3b431f', '#8c9450'),
    echoRim: lin(0, -108, 0, -10, '#d2dc84', 'rgba(170,190,80,.6)', 'rgba(150,170,70,0)'),
    robeEdge: lin(0, -60, 0, -10, 'rgba(210,224,120,0)', 'rgba(210,224,120,.75)', 'rgba(150,170,70,0)'),
    heapFill: lin(-10, -36, 14, 2, '#5d6a30', '#2f3a1e', '#11170e'),
    ash: lin(-10, -36, 14, 2, '#5b5c55', '#33342f', '#151613'),
    hairL: lin(0, -108, -22, -30, '#8f80b4', '#57447f', '#251a42'),
    porcelain: lin(-6, -100, 14, -80, '#5f6d70', '#a3b3a8', '#c9d3bf'),
    boneLit: lin(-4, -100, 18, -78, '#8c8064', '#d8ceaa', '#fbf4d6'),
    suit: lin(-14, -70, 16, -40, '#6b5f92', '#332c4c', '#171425'),
    plate: lin(-14, -46, 14, -28, '#8d80b8', '#473d69', '#1e1930'),
    core: rad(3, -60, 7, '#ffffff', '#f3b8ff', '#a63df0', 'rgba(110,30,200,0)'),
    feather: [
      lin(0, 0, 0, 46, '#1e0810', '#4c101c', '#84202f'),
      lin(0, 0, 0, 46, '#260a12', '#5c1420', '#9a2b38'),
      lin(0, 0, 0, 46, '#300c15', '#701a27', '#b03e46'),
    ],
    coat: lin(-18, -78, 20, -30, '#575062', '#2a2633', '#121018'),
    tail: lin(0, -44, 0, 0, '#2b2633', '#1a1620', '#3d1420'),
    lining: lin(0, -44, 0, 0, '#3c101c', '#7a1c2c'),
    skin: lin(-6, -100, 14, -82, '#56605e', '#a9b3a2'),
    hairD: lin(-12, -108, 12, -82, '#cfd0cc', '#8f8f98', '#4a4656'),
    steel: lin(0, -8, 0, 8, '#d6ccd4', '#6c6070', '#2a222c', '#574a56'),
    horn: lin(-8, -102, -16, -122, '#1d1016', '#6d1c2a', '#d9626a'),
  };
}

function shapes() {
  const p = (d) => new Path2D(d);
  // 날개깃: 뿌리가 (0,0), 아래로 뻗는다
  const vane = p('M-1.6,0 C-6,10 -5.6,30 0,46 C4.6,32 5.6,12 1.6,0 Z');
  return {
    vane,
    quill: p('M0,6 C-1,18 -0.6,30 0,40'),
    // 잔영
    hoodBack: p('M16,-97 C6,-110 -14,-111 -25,-100 C-32,-93 -38,-93 -46,-85 C-39,-85 -36,-82 -34,-76 L-37,-62 L-28,-67 L-25,-55 L-15,-62 L-8,-52 L-1,-60 L6,-54 L10,-61 C0,-66 -4,-76 -1,-86 C2,-93 9,-97 16,-97 Z'),
    hoodLip: p('M15,-98 C23,-98 28,-91 29,-81 L27,-86 L25.6,-83.6 C23,-91 18,-94 13,-93.4 C4,-92 1,-84 2.4,-76 L4.6,-73.6 L3.6,-71.4 C5,-67 8,-63.6 12,-61 L15,-56 L8,-57 C0,-62 -5,-72 -3,-83 C-1,-92 6,-98 15,-98 Z'),
    hoodDark: p('M14,-95 C24,-94 28,-84 26,-74 C24,-64 17,-59 10,-61 C1,-65 -2,-78 2,-87 C5,-93 9,-95 14,-95 Z'),
    hoodRim: p('M15,-97.4 C5,-110.4 -14,-111.6 -25.4,-100.4 C-32,-93.6 -38,-93.4 -46.4,-85 C-38,-92 -32,-91.6 -24.6,-98.6 C-14,-108.6 4,-107.6 15,-97.4 Z'),
    hoodFold: p('M4,-104 C-10,-102 -20,-92 -25,-78 C-18,-90 -8,-97 2,-98 Z M-4,-92 C-14,-84 -18,-74 -17,-64 C-12,-72 -8,-80 -3,-84 Z'),
    robeFold: p('M-22,-78 C-32,-56 -30,-34 -36,-10 C-26,-30 -26,-54 -16,-70 Z M-10,-60 C-18,-42 -14,-26 -20,-6 C-10,-22 -10,-42 -4,-54 Z M0,-34 C-4,-24 0,-14 -3,-2 C4,-14 4,-24 6,-30 Z'),
    robeRim: p('M-36,-60 C-39,-44 -39,-30 -43,-12'),
    cavity: p('M10,-60 C0,-54 -1,-40 5,-29 C9,-23 19,-24 23,-32 C27,-42 24,-56 16,-61 Z'),
    echoEyes: p('M4,-86.4 C7,-86 11.6,-84.4 13.6,-81 C10,-78.8 5.4,-80.6 4,-86.4 Z M25,-86.4 C22.4,-86 18.6,-84.4 17,-81 C20,-78.8 24,-80.6 25,-86.4 Z'),
    echoEyeCore: p('M7,-84 C9.4,-83.4 11,-82.6 12,-81.2 C10,-80.6 7.8,-81.6 7,-84 Z M22.6,-84 C20.6,-83.4 19.2,-82.6 18.4,-81.2 C20,-80.6 22,-81.6 22.6,-84 Z'),
    skullShade: p('M15.4,-80 L13.4,-75.8 L15,-76.4 L16.6,-75.6 Z M4,-79 C6,-77.4 8,-77.6 9,-74 L6.6,-73 C6.4,-76 5,-77 4,-79 Z M24.6,-79 C23,-77.4 22,-77 21.4,-74 L23,-73 C23,-76 24,-77 24.6,-79 Z'),
    ribs: p('M4,-54 Q14,-48 23,-54 M3,-47 Q14,-40 24,-47 M4,-40 Q14,-33 24,-40 M7,-33 Q14,-28 21,-33'),
    spine: p('M7,-60 C2,-50 4,-38 9,-27'),
    // 쓰러진 잔영
    heap: p('M-48,0 C-46,-8 -40,-11 -33,-14 C-29,-24 -18,-28 -8,-29 C-4,-38 12,-41 22,-33 C31,-27 32,-16 30,-9 C37,-8 43,-5 48,0 L36,-1 L30,2 L18,0 L8,3 L-4,0 L-16,3 L-26,0 L-38,2 Z'),
    heapFold: p('M-34,-13 C-22,-16 -14,-16 -8,-28 C-7,-14 -18,-5 -40,-3 C-30,-6 -25,-9 -34,-13 Z M-6,-28 C-8,-14 -2,-6 -8,0 C2,-4 4,-14 0,-26 Z M31,-12 C24,-6 16,-3 10,0 L30,0 C36,-2 36,-6 31,-12 Z'),
    heapHole: p('M7,-27 C16,-32 27,-26 28,-15 L25,-12 L24,-8 L20,-10 L15,-6 L12,-10 C5,-12 2,-22 7,-27 Z'),
    heapRim: p('M-46,-4 C-44,-9 -39,-11 -33,-14 C-29,-24 -18,-28 -8,-29 C-4,-38 12,-41 22,-33 C28,-29 31,-22 31,-15'),
    // 스우
    hairBackL: p('M8,-106 C-6,-112 -20,-104 -21,-88 C-22,-74 -30,-62 -27,-44 C-25,-36 -28,-32 -31,-26 C-20,-30 -16,-38 -17,-48 C-13,-42 -13,-36 -15,-30 C-6,-40 -8,-54 -7,-64 C-6,-76 -2,-86 4,-92 Z'),
    hairLines: p('M-2,-105 C-16,-100 -14,-80 -20,-66 C-25,-54 -21,-44 -24,-34 M2,-102 C-10,-96 -9,-78 -13,-64 C-16,-54 -13,-46 -14,-38 M-9,-104 C-19,-97 -18,-82 -23,-68'),
    bangs: p('M9,-107 C-4,-110 -11,-100 -9,-88 C-8,-80 -10,-76 -12,-70 C-5,-75 -3,-82 -3,-90 C0,-94 3,-97 6,-98 C5,-94 5,-92 4,-89 C8,-92 10,-95 11,-98 C13,-96 15,-93 16,-90 C18,-98 16,-105 9,-107 Z'),
    hairShine: p('M-8,-99 C-5,-103 1,-104 5,-103 M8,-103 C11,-102 13,-100 14.5,-98'),
    bangLines: p('M7,-107 C0,-104 -5,-96 -5,-86 M8,-107 C6,-103 5,-99 5,-94 M9,-107 C12,-103 14,-99 15.4,-94'),
    faceL: p('M-3,-98 C4,-103 14,-101 15,-93 C16,-89 17,-87 17.5,-85.5 C16,-85 15.8,-84 15.4,-82 C14,-78 10,-77 7,-78.5 C1,-81 -4,-88 -3,-98 Z'),
    torsoL: p('M-9,-76 C-3,-80 8,-80 14,-76 C17,-68 13,-60 9,-52 C8,-48 9,-45 10,-42 L-7,-42 C-6,-46 -5,-49 -6,-53 C-10,-60 -12,-69 -9,-76 Z'),
    frameL: p('M2,-74 C10,-72 13,-64 9,-55 M2,-74 C-5,-72 -8,-64 -4,-55 M-7,-66 C-4,-63 -2,-62 -1,-60 M12,-66 C9,-63 8,-62 7,-60 M-4,-55 C0,-51 6,-51 9,-55 M2.5,-52 L2.5,-43'),
    skirtL: p('M-8,-44 L11,-44 C14,-38 18,-32 22,-24 L15,-27 L12,-21 L6,-28 L1,-20 L-4,-28 L-11,-21 L-13,-28 L-20,-23 C-16,-32 -11,-38 -8,-44 Z'),
    skirtRim: p('M-8,-44 C-11,-38 -16,-32 -20,-23 L-13,-28'),
    skirtLines: p('M-3,-43 L-9,-25 M2,-43 L1,-24 M7,-43 L12,-25'),
    // 썩어 드러난 뼈: 얼굴 반쪽, 갈비, 이빨
    decayL: p('M9,-99 C13,-100 15,-97 15,-93 C16,-89 17,-87 17.5,-85.5 C16,-85 15.8,-84 15.4,-82 C14.6,-79.6 12.6,-78.4 10.4,-78 L9,-81 L10.6,-83.4 L8,-85.6 L10,-88.4 L7.6,-91 L10,-94.4 Z'),
    teethL: p('M10.6,-83 L15.6,-83.4 M11.4,-84.6 V-81 M12.9,-84.8 V-81.2 M14.3,-84.8 V-81.6'),
    cracksL: p('M-1,-96 L2,-92 L0.6,-88.6 L3,-85 M2,-92 L5,-93.4 M3,-82 L5.6,-84.4'),
    ribsL: p('M-6,-57 Q1,-52.6 8,-57 M-6.4,-53 Q1,-48.6 8,-53 M-6,-49 Q1,-45 8.6,-49 M1.4,-58 V-43'),
    hollowL: p('M-7,-59 L-2,-57 L3,-59.6 L8.4,-58 L7.4,-52 L9,-46 L4,-43.6 L-2,-45 L-6,-43.6 L-5,-50 Z'),
    ragsL: p('M-9,-44 L12,-44 C15,-37 18,-30 25,-20 L18,-24 L17,-13 L12,-23 L8,-9 L4,-24 L0,-12 L-4,-25 L-9,-8 L-12,-24 L-19,-14 L-18,-25 L-25,-19 C-18,-30 -12,-37 -9,-44 Z'),
    // 데미안
    decayD: p('M8,-86.6 L12,-88 L17,-88.4 C16,-87 16,-86 15.6,-84 C14.5,-80 10,-78.5 7,-80 C4,-80.8 1.6,-82.6 -0.4,-85.4 L3,-86 L5,-84.6 Z'),
    teethD: p('M3,-83.6 Q9,-81.6 15.4,-84 M5,-85 V-81.4 M7,-84.6 V-81 M9,-84.4 V-80.8 M11,-84.6 V-81 M13,-85 V-81.6'),
    cracksD: p('M0,-97 L3,-94.4 L1.6,-91 L4,-88.6 M15,-96 L13,-94'),
    woundD: p('M-7,-68 L-1,-70 L4,-67 L5.6,-60 L3.4,-53 L-3,-51 L-8,-54 L-6,-60 Z'),
    ribsD: p('M-7,-66 Q-1,-62.6 4.6,-65.6 M-7,-61.6 Q-1,-58 5,-61 M-6.6,-57.2 Q-1,-54 4,-56.6 M-6,-68 C-3,-62 -3,-57 -5,-52'),
    torsoD: p('M-13,-78 C-6,-82 8,-82 16,-78 C19,-68 15,-56 13,-46 C14,-40 16,-36 17,-32 L-15,-32 C-14,-38 -12,-42 -11,-47 C-14,-58 -17,-68 -13,-78 Z'),
    seams: p('M-10,-62 C-6,-58 0,-57 4,-58 M-10,-56 C-6,-53 0,-52 4.6,-53 M9.4,-58 C12,-58 14,-59 15,-61 M9.2,-53 L13.6,-54'),
    hornRings: p('M-14.4,-106 C-13,-108 -10,-109 -7,-108 M-16.6,-110.6 C-15,-112 -12.6,-112.6 -10.6,-112 M-16.6,-115.4 C-15.4,-116.4 -14,-116.8 -12.8,-116.4'),
    lapel: p('M-4,-80 C0,-70 4,-62 5,-48 L9,-48 C11,-60 13,-70 11,-80 L6,-70 Z'),
    collar: p('M-13,-77 C-14,-84 -11,-90 -7,-92 C-7,-85 -1,-79 7,-76.6 C11,-77 13,-78.6 15,-81 C18,-79 18,-76 15,-73 L6,-69 Z'),
    faceD: p('M-4,-98 C2,-104 13,-103 15,-95 C15.5,-91 17,-89 17.5,-87.5 C16,-87 16,-86 15.6,-84 C14.5,-80 10,-78.5 7,-80 C1,-82 -5,-89 -4,-98 Z'),
    hairDMain: p('M10,-108 C3,-113 -9,-110 -12,-101 C-18,-99 -20,-93 -24,-91 C-20,-90 -17,-91 -15,-92 C-16,-87 -20,-83 -23,-80 C-17,-80 -13,-83 -10,-87 C-10,-82 -12,-79 -13,-76 C-6,-79 -3,-85 -3,-91 C-1,-94 2,-97 5,-99 C4,-95 4,-93 3,-90 C8,-93 10,-96 11,-99 C13,-97 14,-94 15,-91 C18,-99 17,-105 10,-108 Z'),
    hairDLines: p('M4,-108 C-4,-106 -8,-98 -19,-92 M7,-106 C-2,-102 -5,-92 -17,-82 M10,-105 C5,-101 3,-97 3,-92 M-2,-99 C-4,-92 -7,-86 -11,-79'),
    hornD: p('M-9,-101 C-17,-106 -19,-116 -12,-125 C-13,-117 -9,-111 -2,-107 Z'),
    hornFar: p('M8,-107 C12,-112 12,-118 8,-124 C17,-119 18,-110 13,-104 Z'),
    pauldron: p('M-19,-74 C-19,-84 -8,-88 1,-82 C5,-79 5,-73 3,-69 C-4,-73 -12,-72 -18,-66 Z'),
    pauldron2: p('M-18,-68 C-11,-73 -3,-73 3,-69 C3,-65 2,-63 0,-61 C-5,-65 -11,-64 -16,-60 Z'),
    blade: p('M6,-6 C20,-7 40,-9 56,-7 C62,-6 67,-3 71,1 C62,3 56,6 48,6 L45,4 L41,7 C28,7 16,6 6,5 Z'),
    bladeEdge: p('M6,-6 C20,-7 40,-9 56,-7 C62,-6 67,-3 71,1'),
    bladeLow: p('M71,1 C62,3 56,6 48,6 L45,4 L41,7 C28,7 16,6 6,5 L6,2 C28,3 50,3 71,1 Z'),
    nicks: p('M22,7 L25,2.6 L28,7.2 M39,-8.6 L41,-4 L44,-8 M54,6 L55,2 L58,5 M30,-7 L34,-1 L31,4 M47,-6 L50,0'),
    fuller: p('M10,-1.6 C26,-2.6 40,-3 54,-1.6 L59,0 L53,0.8 C40,0.6 24,0.8 10,0.8 Z'),
    guard: p('M3,-12 C8,-10 9,-5 7,0 C9,5 8,9 3,12 C5,7 2,4 1,0 C2,-4 5,-8 3,-12 Z'),
  };
}

// ── 탐욕의 잔영 ──

const HEM = [[30, -5], [24, -17], [17, -1], [8, -15], [-2, 0], [-11, -14], [-20, -1], [-29, -15], [-44, -3]];

export function echoFigure(r, reach, charging) {
  const { ctx, f } = r;
  const a = art(r);
  const wind = Math.max(0, -reach);
  const hit = Math.max(0, reach);
  const sway = (k) => Math.sin(f * 0.07 + k * 1.3) * 3.5;
  ctx.transform(1, 0, -reach * 0.11, 1, 0, 0); // 발은 두고 윗몸만 기운다

  // 발밑 안개와 뒤쪽 누더기
  glow(r, 'green', -4, -10, 44, 0.16);
  for (let k = 0; k < 6; k++) shred(ctx, -34 + k * 12, -34, 11, 30 + hash(k) * 6, sway(k + 3) * 1.6 - 5, a.shred);
  arm(r, 2, -66, 20 + hit * 18 - wind * 2, -30 - wind * 34 - hit * 14, 0.8, '#1c2514', '#46522a', '#8d9660', wind, hit);

  ctx.beginPath();
  ctx.moveTo(14, -70);
  ctx.bezierCurveTo(28, -54, 24, -30, HEM[0][0] + sway(0), HEM[0][1]);
  for (let k = 1; k < HEM.length; k++) {
    const [x, y] = HEM[k];
    const [px, py] = HEM[k - 1];
    ctx.quadraticCurveTo((x + px) / 2 + 3, Math.min(y, py) + 3, x + sway(k), y);
  }
  ctx.bezierCurveTo(-38, -34, -42, -62, -28, -78);
  ctx.bezierCurveTo(-18, -92, 4, -90, 14, -70);
  ctx.fillStyle = a.robe;
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (const g of [a.robeLit, a.robeDark]) {
    ctx.fillStyle = g;
    ctx.fillRect(-74, -98, 146, 98);
  }
  fill(ctx, a.robeFold, 'rgba(8,13,8,.42)');
  ctx.restore();
  line(ctx, a.robeRim, a.robeEdge, 1.1);

  // 벌어진 옷 사이의 갈비뼈
  fill(ctx, a.cavity, '#080b07');
  ctx.lineCap = 'round';
  line(ctx, a.spine, '#5a6434', 3);
  line(ctx, a.ribs, '#4a5329', 3.4);
  line(ctx, a.ribs, '#a9b46c', 1.6);
  ctx.lineCap = 'butt';

  // 두건 속 얼굴
  const eye = charging ? '#ff8a3c' : '#f7ff7a';
  const jaw = 3 + wind * 5 + hit * 7;
  fill(ctx, a.hoodDark, '#070a06');
  ctx.fillStyle = a.face;
  ctx.beginPath();
  ctx.moveTo(3, -84);
  ctx.bezierCurveTo(8, -90, 22, -90, 25, -82);
  ctx.bezierCurveTo(25, -78, 23, -76, 23, -73);
  ctx.lineTo(7, -73);
  ctx.bezierCurveTo(6, -77, 3, -79, 3, -84);
  ctx.fill();
  fill(ctx, a.skullShade, '#0c0f08');
  ctx.beginPath(); // 아래턱
  ctx.moveTo(6, -73 + jaw * 0.5);
  ctx.bezierCurveTo(8, -67 + jaw, 20, -66 + jaw, 23, -72 + jaw * 0.7);
  ctx.lineTo(21, -69 + jaw);
  ctx.bezierCurveTo(16, -62 + jaw, 9, -63 + jaw, 6, -73 + jaw * 0.5);
  ctx.fillStyle = '#7d8649';
  ctx.fill();
  ctx.fillStyle = '#e6ecb0';
  ctx.beginPath();
  for (let k = 0; k < 5; k++) {
    const x = 8 + k * 3.2;
    const long = k === 1 || k === 4 ? 5.5 : 3.6;
    ctx.moveTo(x, -74);
    ctx.lineTo(x + 1.4, -74 + long);
    ctx.lineTo(x + 2.8, -74);
    if (k < 4) {
      ctx.moveTo(x + 1, -68.4 + jaw);
      ctx.lineTo(x + 2.4, -72 + jaw);
      ctx.lineTo(x + 3.6, -68.4 + jaw);
    }
  }
  ctx.fill();
  glow(r, charging ? 'red' : 'gold', 14, -82, 17 + wind * 7, 0.45 + wind * 0.3);
  ctx.fillStyle = eye; // 바깥이 치켜 올라간 눈
  ctx.fill(a.echoEyes);
  fill(ctx, a.echoEyeCore, '#fffbe0');

  fill(ctx, a.hoodBack, a.hood);
  fill(ctx, a.hoodFold, 'rgba(12,18,9,.45)');
  fill(ctx, a.hoodLip, a.lip);
  fill(ctx, a.hoodRim, a.echoRim);

  arm(r, -8, -60, 34 + hit * 20 + wind * 4, -36 - wind * 62 - hit * 8, 1, '#333e20', '#8b9a4c', '#e2e9ac', wind, hit);
  // 어깨에서 늘어진 찢긴 소매
  ctx.save();
  ctx.translate(-9, -62);
  ctx.rotate(-0.35 - hit * 0.35 - wind * 0.7);
  shred(ctx, 5, -3, 9, 20, 2 + sway(5) * 0.4, '#2b371c');
  shred(ctx, -3, -4, 11, 25, sway(6) * 0.4, '#4a5829');
  shred(ctx, 1, -5, 7, 15, 1, '#75843f');
  ctx.restore();
  // 흩어지는 안개 알갱이
  for (let k = 0; k < 5; k++) {
    const t = ((f * 0.011 + hash(k + 9)) % 1 + 1) % 1;
    glow(r, 'gold', -46 + hash(k) * 84 - t * 12, -2 - t * 30, 5 * (1 - t) + 2, Math.sin(t * Math.PI) * 0.4);
  }
}

/** 마디진 긴 팔과 발톱. s는 굵기 */
function arm(r, x0, y0, x1, y1, s, dark, lit, nail, wind, hit) {
  const { ctx } = r;
  const ex = mix(x0, x1, 0.42) + 4 * wind;
  const ey = Math.max(y0, y1) + 12 - hit * 6 - wind * 6;
  tube(ctx, x0, y0, ex, ey, 7 * s, 4 * s, dark, lit);
  tube(ctx, ex, ey, x1, y1, 4.6 * s, 3 * s, dark, lit);
  dot(ctx, ex, ey, 3.2 * s, dark);
  dot(ctx, ex - 0.8, ey - 0.8, 1.6 * s, lit);
  const base = mix(0.75, -0.75, wind) - hit * 0.65;
  dot(ctx, x1, y1, 3.8 * s, dark);
  for (let k = 0; k < 4; k++) {
    const q = base + (k - 1.5) * (0.34 + hit * 0.1);
    const kx = x1 + Math.cos(q) * 8 * s;
    const ky = y1 + Math.sin(q) * 8 * s;
    tube(ctx, x1, y1, kx, ky, 2.8 * s, 2.2 * s, dark, lit);
    claw(ctx, kx, ky, q + 0.12, 13 * s, 2.8 * s, 3.5, nail);
  }
}

export function downedFigure(r, m, def) {
  const { ctx, f } = r;
  const a = art(r);
  const alive = m.revives > 0;
  const t = alive ? clamp(1 - m.downed / Math.max(1, def?.downed_frames ?? 720)) : 0; // 부활이 가까울수록 1
  const breath = Math.sin(f * (0.05 + t * 0.12));

  const harmful = alive && def?.downed_touch_damage !== 0; // 닿아도 아프지 않으면 연기를 두르지 않는다
  if (harmful) glow(r, 'purple', 4, -18, 40 + t * 26 + breath * 3, 0.25 + t * 0.55);
  ctx.save();
  ctx.scale(1, 1 + breath * 0.012 + t * 0.1);
  // 바닥에 늘어진 손
  const bone = alive ? '#66713a' : '#4b4c45';
  const nail = alive ? '#b9c27c' : '#7d7e74';
  rod(ctx, 24, -5, 40, -3, 4, 3, bone);
  for (let k = 0; k < 3; k++) claw(ctx, 40, -4 + k, -0.25 + k * 0.2, 11, 2.4, 2, nail);
  fill(ctx, a.heap, alive ? a.heapFill : a.ash);
  fill(ctx, a.heapFold, 'rgba(6,9,6,.5)');
  fill(ctx, a.heapHole, '#060806');
  const flick = alive ? 0.35 + t * 0.55 + breath * 0.12 : 0.16 + 0.08 * breath;
  faded(ctx, flick, () => {
    ctx.fillStyle = alive ? '#f0f47c' : '#c98a52';
    ctx.beginPath();
    ctx.ellipse(12, -20, 3.4, 1.2 + t * 0.8, 0.35, 0, TAU);
    ctx.ellipse(21, -19, 2.8, 1.1 + t * 0.8, -0.35, 0, TAU);
    ctx.fill();
  });
  line(ctx, a.heapRim, alive ? '#a8b75a' : '#83847a', 1.1);
  if (alive) faded(ctx, 0.25 + t * 0.75, () => line(ctx, a.heapRim, '#c490ff', 1.6));
  ctx.restore();

  if (harmful) {
    // 둘레에서 빨려 드는 기운. 시간이 갈수록 많고 빠르다
    const n = 5 + Math.floor(t * 9);
    for (let k = 0; k < n; k++) {
      const u = (f * 0.014 + hash(k + 20)) % 1;
      const q = Math.PI * (1.05 + hash(k + 40) * 0.9) + u * 0.9;
      const d = (1 - u) * 52 + 6;
      const [x, y] = [6 + Math.cos(q) * d, -16 + Math.sin(q) * d * 0.9];
      const [x2, y2] = [6 + Math.cos(q - 0.3) * (d + 13), -16 + Math.sin(q - 0.3) * (d + 13) * 0.9];
      faded(ctx, Math.sin(u * Math.PI) * (0.4 + t * 0.5), () => {
        claw(ctx, x, y, Math.atan2(y2 - y, x2 - x), 15, 2 + t, 2.5, '#c99bff');
        dot(ctx, x, y, 1 + t / 2, '#ead6ff');
      });
    }
  } else if (!alive) {
    // 식은 재가 천천히 흩어진다
    for (let k = 0; k < 8; k++) {
      const u = (f * 0.005 + hash(k + 20)) % 1;
      const x = -34 + hash(k + 40) * 68 + Math.sin(u * 5 + k) * 5;
      faded(ctx, Math.sin(u * Math.PI) * 0.55, () => dot(ctx, x, -10 - u * 32, 1.5 - u * 0.7, k % 4 ? '#8c8d84' : '#b0714a'));
    }
  }
}

// ── 스우 ──

// 케이블: 등에서 나와 [굽이1, 굽이2, 끝], 공격할 때 끝이 옮겨 갈 거리, 끝 모양
const CABLES = [
  [-30, -78, -58, -50, -46, -16, 8, 4, 'claw'],
  [-28, -92, -62, -96, -56, -58, 6, -8, 'gun'],
  [-20, -104, -44, -122, -54, -92, 16, -12, 'claw'],
];

function cable(r, i, reach, power) {
  const { ctx, f } = r;
  const [ax, ay, bx, by, ex, ey, mx, my, tip] = CABLES[i];
  const s = Math.sin(f * 0.06 + i * 1.7) * 3;
  const lean = reach > 0 ? reach : reach * 0.25; // 당길 때는 몸 가까이에 머문다
  const x = ex + mx * lean + s * 0.6;
  const y = ey + my * Math.abs(reach) + s;
  const path = new Path2D();
  path.moveTo(-3, -70 + i * -2);
  path.bezierCurveTo(ax, ay, bx + mx * lean * 0.5, by + s, x, y);
  line(ctx, path, '#15111f', 6);
  ctx.setLineDash([2.6, 1.4]);
  line(ctx, path, '#4e4570', 5);
  line(ctx, path, '#9184b8', 1.9);
  ctx.setLineDash([]);
  // 마디 사이로 흐르는 빛
  ctx.setLineDash([5, 17]);
  ctx.lineDashOffset = -f * 0.5 - i * 7;
  faded(ctx, 0.35 + power * 0.65, () => line(ctx, path, power > 0.5 ? '#f0b0ff' : '#b46cf5', 1.5 + power * 1.2));
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(y - (by + s), x - (bx + mx * lean * 0.5)));
  if (tip === 'gun') {
    rod(ctx, -2, 0, 9, 0, 9, 7, '#2a243c');
    rod(ctx, -1, -1.6, 8, -1.4, 3, 2, '#9c90c4');
    ctx.fillStyle = '#15111f';
    ctx.fillRect(9, -3.6, 4, 7.2);
    dot(ctx, 12.6, 0, 2, '#d98cff');
  } else {
    dot(ctx, 0, 0, 4.4, '#2a243c');
    dot(ctx, -0.8, -1, 2, '#9c90c4');
    claw(ctx, 2, 0, 0, 11, 3, 0, '#4d4470');
    // 벌어졌다 안으로 굽는 집게발
    for (const k of [-1, 1]) {
      const q = k * (0.75 + power * 0.3);
      const [kx, ky] = [Math.cos(q) * 7, Math.sin(q) * 7];
      tube(ctx, 0, 0, kx, ky, 3.4, 2.8, '#2a243c', '#9c90c4');
      claw(ctx, kx, ky, k * 0.25, 11, 3, -k * 3, '#a89ccb');
    }
  }
  ctx.restore();
  if (power > 0.3) glow(r, 'purple', x, y, 11 + power * 6, power * 0.6);
}

export function lotusFigure(r, reach) {
  const { ctx, f } = r;
  const a = art(r);
  const power = clamp(Math.abs(reach) * 1.1 - 0.1);
  const bob = Math.sin(f * 0.06) * 4;
  ctx.translate(0, -15 + bob);
  ctx.transform(1, 0, -reach * 0.05, 1, 0, 0);
  wisps(r, 'purple', '#e3b4ff');
  for (let i = 0; i < CABLES.length; i++) cable(r, i, reach, power);

  const wave = Math.sin(f * 0.05) * 0.03 - reach * 0.05;
  ctx.save();
  ctx.transform(1, 0, wave, 1, wave * 95, 0);
  fill(ctx, a.hairBackL, a.hairL);
  line(ctx, a.hairLines, 'rgba(30,14,70,.5)', 1.6);
  line(ctx, a.hairLines, 'rgba(200,172,255,.38)', 0.7);
  ctx.restore();

  // 공중에 늘어뜨린 구체 관절 다리
  const kick = Math.sin(f * 0.06 + 1) * 1.5 - reach * 3;
  leg(ctx, -4, -34, -9 + kick, -17, -15 + kick * 1.6, 1, '#3a3353', '#8f83b6', '#9488b2');
  leg(ctx, 6, -34, 9 + kick * 0.6, -16, 4 + kick, 5, '#4a4234', '#e2d8b4', '#a3b0a6');
  // 뒤쪽 팔
  jointed(ctx, 11, -72, 20 + reach * 5, -58, 27 + reach * 9, -50 - power * 14, '#3a3353', '#75699a');

  fill(ctx, a.ragsL, '#1b1626');
  fill(ctx, a.skirtL, a.plate);
  line(ctx, a.skirtLines, 'rgba(12,8,22,.7)', 1);
  line(ctx, a.skirtRim, RIM_L, 1.1);
  fill(ctx, a.torsoL, a.suit);
  // 배는 썩어 비었고 갈비뼈가 드러난다
  fill(ctx, a.hollowL, '#0b0810');
  line(ctx, a.ribsL, '#2b2420', 3);
  line(ctx, a.ribsL, '#d6cba6', 1.7);
  dot(ctx, 2.5, -61, 7, '#0d0916');
  glow(r, 'purple', 3, -60, 16 + power * 16, 0.55 + power * 0.4);
  dot(ctx, 3, -60, 6 + power, a.core);
  line(ctx, a.frameL, '#181226', 3);
  line(ctx, a.frameL, '#b7a9dd', 1.3);

  // 머리
  rod(ctx, 3, -80, 3, -75, 5, 5, '#8d80a6');
  fill(ctx, a.faceL, a.porcelain);
  fill(ctx, a.decayL, a.boneLit);
  line(ctx, a.decayL, 'rgba(50,26,44,.8)', 0.8);
  line(ctx, a.teethL, '#2a2024', 0.7);
  line(ctx, a.cracksL, 'rgba(40,30,52,.8)', 0.8);
  ctx.fillStyle = 'rgba(80,50,120,.35)'; // 앞머리 그늘
  ctx.beginPath();
  ctx.ellipse(5, -96, 11, 4.5, 0.15, 0, TAU);
  ctx.fill();
  glow(r, 'purple', 13, -90, 6 + power * 5, 0.2 + power * 0.4);
  // 한쪽은 꺼져 가는 눈, 뼈가 드러난 쪽은 불꽃만 남은 눈구멍
  ctx.fillStyle = '#1a0f22';
  ctx.beginPath();
  ctx.ellipse(5.8, -89.6, 3, 2.5, 0.15, 0, TAU);
  ctx.ellipse(13, -89.8, 2.6, 3.2, -0.1, 0, TAU);
  ctx.fill();
  dot(ctx, 6.2, -89.6, 1.3, '#c7a3d6');
  dot(ctx, 13.1, -89.6, 1.5, '#ff9cff');
  dot(ctx, 13.2, -89.8, 0.7, '#ffffff');
  ctx.strokeStyle = 'rgba(24,12,30,.75)'; // 검게 흘러내린 자국
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(5, -87.4);
  ctx.quadraticCurveTo(4.4, -84, 5.4, -80.6);
  ctx.moveTo(7, -87.4);
  ctx.lineTo(6.9, -84);
  ctx.stroke();
  fill(ctx, a.bangs, a.hairL);
  line(ctx, a.hairShine, 'rgba(222,200,255,.32)', 1.2);
  line(ctx, a.bangLines, 'rgba(36,18,80,.55)', 0.8);
  // 귀 자리의 기계 장식
  dot(ctx, -5, -91, 4.4, '#231c36');
  dot(ctx, -5.4, -91.6, 2.8, '#8d80b8');
  dot(ctx, -5, -91, 1.4, '#e58cff');
  claw(ctx, -6, -94, -1.9, 15, 3, 2, '#7f73a8');

  jointed(ctx, -7, -73, -3 + reach * 9 + power * 3, -54 - power * 8, 14 + reach * 19, -44 - power * 28, '#5b5240', '#ddd3ae');
}

/** 죽은 몸 뒤에서 피어오르는 혼불. 아래가 둥글고 위로 갈수록 가늘어진다. */
function wisps(r, name, color) {
  const { ctx, f } = r;
  for (let k = 0; k < 6; k++) {
    const p = (hash(k + 2) + f * (0.007 + hash(k) * 0.005)) % 1;
    const x = -6 + ((k + 0.5) / 6 - 0.5) * 84 + Math.sin(f * 0.05 + k * 2) * 4;
    const y = -6 - p * 104;
    const q = Math.sin(p * Math.PI);
    const w = (2.6 + hash(k + 11) * 1.4) * (1 - p * 0.45);
    const tip = Math.sin(f * 0.13 + k * 1.9) * 6;
    glow(r, name, x, y, 13, 0.4 * q);
    for (const [n, a, c] of [[1, 0.34, color], [0.5, 0.42, '#fff2f4']]) {
      faded(ctx, a * q, () => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(x + tip * n, y - w * 6 * n);
        ctx.bezierCurveTo(x - w * 0.5 * n, y - w * 3.6 * n, x + w * 1.7 * n, y - w * 2 * n, x + w * n, y);
        ctx.arc(x, y, w * n, 0, Math.PI);
        ctx.bezierCurveTo(x - w * 1.3 * n, y - w * 2 * n, x - w * 1.1 * n, y - w * 3 * n, x + tip * n, y - w * 6 * n);
        ctx.fill();
      });
    }
  }
}

/** 구체 관절 팔과 가는 손가락 */
function jointed(ctx, x0, y0, xm, ym, x1, y1, dark, lit) {
  tube(ctx, x0, y0, xm, ym, 5, 3.6, dark, lit);
  tube(ctx, xm, ym, x1, y1, 4.4, 2.8, dark, lit);
  for (const [x, y, q] of [[x0, y0, 3.6], [xm, ym, 2.7]]) {
    dot(ctx, x, y, q, '#1d172c');
    dot(ctx, x - 0.5, y - 0.6, q * 0.55, lit);
  }
  const q = Math.atan2(y1 - ym, x1 - xm);
  for (const k of [-1, 0, 1]) claw(ctx, x1, y1, q + k * 0.42, 8, 2, k, lit);
}

/** 넓적다리, 구체 무릎, 발끝을 아래로 늘어뜨린 발. (x1, y1)이 발끝 */
function leg(ctx, x0, y0, xk, yk, x1, y1, dark, lit, skin) {
  const [ax, ay] = [x1 - 4, y1 - 9]; // 발목
  tube(ctx, x0, y0, xk, yk, 7.5, 5, dark, skin);
  tube(ctx, xk, yk, ax, ay, 6, 3.2, '#221c34', lit);
  ctx.fillStyle = lit;
  ctx.beginPath();
  ctx.moveTo(ax - 1.8, ay - 0.6);
  ctx.quadraticCurveTo(ax - 2.8, ay + 3.4, ax - 0.4, ay + 4.2); // 뒤꿈치
  ctx.quadraticCurveTo(ax + 1.4, ay + 5.4, x1, y1);
  ctx.quadraticCurveTo(ax + 5.6, ay + 4, ax + 1.8, ay - 0.8);
  ctx.fill();
  dot(ctx, ax, ay, 1.9, '#1d172c');
  dot(ctx, xk, yk, 3, '#1d172c');
  dot(ctx, xk - 0.5, yk - 0.6, 1.7, lit);
  edge(ctx, x0, y0, xk, yk, 7.5, 5, RIM_L, 1.1);
  edge(ctx, xk, yk, ax, ay, 6, 3.2, RIM_L, 1.1);
}

// ── 데미안 ──

/** 외날개: 긴 깃, 가운데 깃, 덮깃이 차례로 겹친다 */
const FEATHERS = [
  [9, 1.02, 1.95, 0.32],
  [8, 0.8, 1.75, 0.42],
  [7, 0.52, 1.5, 0.5],
].flatMap(([n, len, spread, start], row) =>
  Array.from({ length: n }, (_, k) => {
    const t = k / (n - 1);
    // 날개뼈를 따라 뿌리를 놓고, 끝으로 갈수록 바깥으로 눕힌다
    const u = mix(0.08, 1, t);
    return {
      row,
      x: -4 - u * 40 - Math.sin(u * Math.PI) * 4,
      y: -70 - Math.sin(u * 1.9) * 36,
      turn: start * 0.4 + t * spread * 0.62,
      len: len * (0.72 + 0.4 * Math.sin((0.25 + t * 0.6) * Math.PI)) * (0.7 + 0.45 * hash(k * 3 + row)),
    };
  }).filter((_, k) => hash(k * 5 + row * 11 + 2) > 0.3), // 깃이 군데군데 빠져 있다
);

/** 깃이 빠진 자리로 드러난 날개뼈: 마디까지의 굽이와 마디, 끝 뼈의 각도와 길이 */
const WING_BONES = [
  [-28, -86, -25, -66, 1.75, 13],
  [-40, -88, -39, -61, 1.85, 15],
  [-49, -88, -53, -64, 2.0, 15],
  [-60, -88, -66, -70, 2.2, 13],
];
const WING_FINGERS = new Path2D(WING_BONES.map(([cx, cy, x, y]) => `M-34,-106 Q${cx},${cy} ${x},${y}`).join(' '));

function wing(r, a, reach) {
  const { ctx, f } = r;
  const flap = Math.sin(f * 0.08) * 0.05 + reach * 0.12;
  ctx.save();
  ctx.translate(-4, -70);
  ctx.rotate(flap);
  ctx.scale(0.88, 0.94);
  ctx.translate(4, 70);
  ctx.lineCap = ctx.lineJoin = 'round';
  line(ctx, WING_FINGERS, '#1c0e12', 4.6);
  line(ctx, WING_FINGERS, '#a8977c', 2.6);
  line(ctx, WING_FINGERS, '#efe3c0', 0.8);
  for (const [, , x, y, q, len] of WING_BONES) {
    claw(ctx, x, y, q, len + 1.6, 5.4, 5, '#1c0e12');
    claw(ctx, x, y, q, len, 3.4, 4.6, '#cdbd98');
    dot(ctx, x, y, 3, '#1c0e12');
    dot(ctx, x, y, 2.1, '#b8a688');
    dot(ctx, x - 0.5, y - 0.6, 0.9, '#efe3c0');
  }
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  for (const q of FEATHERS) {
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.rotate(q.turn + flap * 0.6);
    ctx.scale(1, q.len);
    fill(ctx, a.vane, a.feather[q.row]);
    ctx.strokeStyle = 'rgba(20,4,10,.6)';
    ctx.lineWidth = 0.9;
    ctx.stroke(a.vane);
    line(ctx, a.quill, 'rgba(236,150,140,.24)', 0.6);
    ctx.restore();
  }
  // 날개뼈
  const bone = new Path2D('M-4,-70 C-10,-92 -24,-108 -34,-106 C-42,-105 -46,-100 -49,-93');
  ctx.lineCap = 'round';
  line(ctx, bone, '#3a0d17', 6);
  line(ctx, bone, '#a8977c', 3.6);
  line(ctx, bone, '#f4e9c8', 1);
  ctx.lineCap = 'butt';
  claw(ctx, -34, -106, -1.9, 9, 3.4, -2, '#c9525a');
  ctx.restore();
}

const STILL = { at: 0, half: 0, amount: 0 };

/** plunge: 대검을 아래로 겨눈 정도, high: 떠 있는 높이, walk: 걸음 주기에서의 자리와 보폭의 반 */
export function damienFigure(r, reach, plunge = 0, high = 0, walk = STILL) {
  const { ctx, f } = r;
  const a = art(r);
  const wind = Math.max(0, -reach);
  const hit = Math.max(0, reach);
  const power = Math.max(wind, hit, plunge);
  ctx.transform(1, 0, -reach * 0.07, 1, 0, 0);
  // 두 발이 벌어질 때 몸이 낮아진다
  const dip = walk.amount * (1 + 1.8 * Math.cos(walk.at * TAU) ** 2);
  ctx.translate(0, dip);
  wisps(r, 'red', '#ff9a86');
  wing(r, a, high > 0 ? -1.6 + Math.sin(f * 0.5) * 0.5 : reach - plunge * 0.8);

  // 뒤 코트 자락
  const s = (k) => Math.sin(f * 0.07 + k) * 2.5 - hit * 7 - walk.amount * 4;
  for (const [x, w, len, k] of [[-13, 15, 40, 0], [-4, 16, 36, 1.2]]) shred(ctx, x, -44, w, len, s(k) - 8, a.lining, RIM_D);

  // 다리와 각반
  boot(ctx, ...stride(-5, -9 - hit * 3, -13 - hit * 5, walk, 0.5, dip), '#1d1925', '#5a5268');
  boot(ctx, ...stride(7, 11 + hit * 4, 11 + hit * 5, walk, 0, dip), '#272230', '#877d94');

  fill(ctx, a.torsoD, a.coat);
  fill(ctx, a.lapel, '#4a1420');
  // 찢긴 가슴 안의 갈비와 꺼지지 않는 불씨
  fill(ctx, a.woundD, '#0c0609');
  glow(r, 'red', -1.5, -60, 9 + power * 6, 0.5 + power * 0.4);
  line(ctx, a.ribsD, '#2a1c1a', 2.8);
  line(ctx, a.ribsD, '#d8cca6', 1.6);
  ctx.strokeStyle = 'rgba(226,122,120,.55)';
  ctx.lineWidth = 0.9;
  ctx.stroke(a.lapel);
  line(ctx, a.seams, 'rgba(8,6,12,.6)', 1.6);
  line(ctx, a.seams, 'rgba(178,164,190,.45)', 0.7);
  // 앞 자락
  shred(ctx, -9, -44, 15, 36, s(2) - 5, a.tail);
  shred(ctx, 12, -44, 11, 30, s(3) * 0.6 + 5, a.tail);
  // 허리띠
  ctx.fillStyle = '#120d13';
  ctx.beginPath();
  ctx.moveTo(-12, -50);
  ctx.quadraticCurveTo(2, -45, 13.5, -50);
  ctx.lineTo(13.5, -44);
  ctx.quadraticCurveTo(2, -39, -12.5, -44);
  ctx.fill();
  ctx.fillStyle = '#c9a25c';
  ctx.fillRect(3, -47.6, 6.4, 5.6);
  ctx.fillStyle = '#5a1420';
  ctx.fillRect(4.8, -46, 2.8, 2.6);

  // 머리
  fill(ctx, a.hornFar, '#4a1420');
  rod(ctx, 3, -82, 4, -76, 6, 7, '#8b767c');
  fill(ctx, a.faceD, a.skin);
  fill(ctx, a.decayD, a.boneLit);
  line(ctx, a.decayD, 'rgba(44,16,20,.8)', 0.8);
  line(ctx, a.teethD, '#2a1a1a', 0.8);
  line(ctx, a.cracksD, 'rgba(40,20,28,.8)', 0.8);
  ctx.fillStyle = 'rgba(50,24,44,.4)';
  ctx.beginPath();
  ctx.ellipse(5, -98, 11, 5, 0.15, 0, TAU);
  ctx.fill();
  glow(r, 'red', 13, -92, 5 + power * 4, 0.15 + power * 0.4);
  ctx.strokeStyle = '#2a1820';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(3.4, -94.4);
  ctx.lineTo(8, -92.8);
  ctx.moveTo(15, -94);
  ctx.lineTo(11.4, -92.8);
  ctx.stroke();
  // 움푹 꺼진 눈구멍에 붉은 불이 켜져 있다
  ctx.fillStyle = '#140a10';
  ctx.beginPath();
  ctx.ellipse(6, -91.6, 3, 2.5, 0.2, 0, TAU);
  ctx.ellipse(13.2, -91.6, 2.4, 2.5, -0.2, 0, TAU);
  ctx.fill();
  dot(ctx, 6.4, -91.4, 1.4, '#ff3b40');
  dot(ctx, 13.2, -91.4, 1.3, '#ff3b40');
  dot(ctx, 6.5, -91.6, 0.6, '#ffe0c0');
  dot(ctx, 13.3, -91.6, 0.5, '#ffe0c0');
  fill(ctx, a.collar, '#24202c');
  fill(ctx, a.hairDMain, a.hairD);
  line(ctx, a.hairDLines, 'rgba(96,84,116,.65)', 0.8);
  fill(ctx, a.hornD, a.horn);
  line(ctx, a.hornRings, 'rgba(20,6,12,.55)', 1);

  // 대검과 앞팔
  // 강하할 때는 칼끝을 아래로 세워 쥐고, 땅에 닿으면 칼이 박힌다
  const hx = mix(24 + hit * 12 + wind * 7, 17, plunge);
  const hy = mix(-54 - wind * 45 - hit * 4, high > 0 ? -44 : -58, plunge);
  const angle = mix(reach < 0 ? mix(0.5, -2.25, wind) : mix(0.5, 0.05, hit), Math.PI / 2, plunge);
  // 손잡이를 함께 쥔 뒤쪽 팔
  const [gx, gy] = [hx - Math.cos(angle) * 8, hy - Math.sin(angle) * 8];
  tube(ctx, 11, -73, 18 + hit * 4, -62 - wind * 14, 7, 5.5, '#120f17', '#3f3948');
  tube(ctx, 18 + hit * 4, -62 - wind * 14, gx, gy, 6, 4.6, '#120f17', '#4d4656');
  sword(r, a, hx, hy, angle, power);
  dot(ctx, gx, gy, 3.4, '#2a2430');
  tube(ctx, -8, -73, 6 + hit * 6, -56 - wind * 16, 8.5, 6.5, '#1d1924', '#5b5468');
  tube(ctx, 6 + hit * 6, -56 - wind * 16, hx, hy, 6, 4.2, '#3c3226', '#ddd2ac');
  dot(ctx, hx, hy, 3.8, '#3c3226');
  dot(ctx, hx - 0.8, hy - 1, 2.2, '#efe4c0');
  fill(ctx, a.pauldron2, '#1b1620');
  fill(ctx, a.pauldron, a.coat);
  ctx.strokeStyle = '#a99cac';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-19, -74);
  ctx.bezierCurveTo(-19, -84, -8, -88, 1, -82);
  ctx.stroke();
  dot(ctx, -8, -78, 1.8, '#c93a48');
}

function sword(r, a, x, y, angle, power) {
  const { ctx } = r;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  rod(ctx, -13, 0, 4, 0, 3.4, 3.4, '#3b1a20');
  dot(ctx, -14, 0, 3, '#8d7a62');
  fill(ctx, a.blade, a.steel);
  fill(ctx, a.bladeLow, 'rgba(18,10,18,.55)');
  line(ctx, a.bladeEdge, '#efe4ea', 1);
  ctx.save(); // 칼날을 따라 길게 번지는 빛
  ctx.scale(1, 0.4);
  glow(r, 'red', 36, 0, 42, 0.25 + power * 0.5);
  ctx.restore();
  fill(ctx, a.fuller, power > 0.5 ? '#ff7a70' : '#d5303f');
  line(ctx, a.nicks, 'rgba(14,6,10,.85)', 1.1); // 이 빠지고 금 간 날
  fill(ctx, a.guard, '#7a6a50');
  dot(ctx, 5, 0, 2.4, '#e0394a');
  ctx.restore();
}

/** 선 자세와 걷는 자세를 섞은 [엉덩이, 무릎, 발목, 발의 기울기]. 걸음의 앞 반은 디디고 뒤 반은 앞으로 옮긴다. */
function stride(x0, xk, x1, { at, half, amount }, offset, dip) {
  const u = (((at + offset) % 1) + 1) % 1;
  const t = clamp(u * 2 - 1);
  const hx = mix(x0, x0 * 0.65, amount);
  const lift = Math.sin(t * Math.PI) * 5 * amount;
  const foot = hx + (u < 0.5 ? half * (1 - 4 * u) : half * mix(-1, 1, smooth(t)));
  const fx = mix(x1, foot, amount);
  const fy = -3 - lift - dip;
  // 무릎은 앞으로 굽는다
  const [dx, dy] = [fx - hx, fy + 36];
  const d = Math.hypot(dx, dy);
  const bend = Math.sqrt(Math.max(0, 17.8 ** 2 - (d / 2) ** 2));
  const kx = mix(xk, hx + dx / 2 + (dy / d) * bend, amount);
  const ky = mix(-19, -36 + dy / 2 - (dx / d) * bend, amount);
  return [hx, -36, kx, ky, fx, fy, t > 0 ? Math.sin(t * TAU) * 0.35 * amount : 0];
}

/** 무릎받이와 뾰족한 장화. tilt가 양수면 발끝이 아래로 기운다. */
function boot(ctx, x0, y0, xk, yk, x1, y1, tilt, dark, lit) {
  tube(ctx, x0, y0, xk, yk, 10, 7.5, dark, lit);
  tube(ctx, xk, yk, x1, y1, 7.6, 5.4, dark, lit);
  ctx.save();
  ctx.translate(x1, y1);
  ctx.rotate(tilt);
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.moveTo(-4, -2);
  ctx.quadraticCurveTo(4, -5, 11, 3);
  ctx.lineTo(-4, 3);
  ctx.fill();
  ctx.strokeStyle = lit;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(1, -2.6);
  ctx.quadraticCurveTo(5.6, -1.8, 10, 2.4);
  ctx.stroke();
  ctx.restore();
  claw(ctx, xk - 2, yk + 3, -1.1, 9, 6, 1, lit);
  edge(ctx, x0, y0, xk, yk, 10, 7.5, RIM_D, 1.2);
  edge(ctx, xk, yk, x1, y1, 7.6, 5.4, RIM_D, 1.2);
}
