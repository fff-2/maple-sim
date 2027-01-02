// 플레이어의 자세와 몸. 발이 원점이고 오른쪽을 보며, 키 70에 폭 40이다.
import { clamp, easeOut, elbow, makeCanvas, mix, ribbon, smooth, taper, TAU } from './kit.js';

const INK = '#0b0e20';

/** 직업별 옷차림. 세 색은 어두운 쪽부터 밝은 쪽이다. long이면 긴 머리와 망토. */
export const LOOKS = {
  basic: {
    coat: ['#5c3216', '#b56e30', '#f2bb70'], trim: '#ffd98a', leather: '#3a2012',
    leg: ['#2c3630', '#66785c'], boot: ['#3a2216', '#8a5a34'], glove: '#5a3620',
    sleeve: ['#7c4a22', '#e3b070'], metal: ['#5c6476', '#aeb8c8', '#f4f8ff'],
    hair: ['#4a2912', '#8f5626', '#d9a05a'], cloth: ['#8a1f2c', '#d8404a', '#ff8f7a'], eye: '#3f7a52',
    blade: ['#ffffff', '#cfd9e8', '#7e8ca8'], guard: ['#8a5a20', '#ffd97a'], long: false,
  },
  // 대전 상대. 기본 캐릭터와 모습은 같고 색만 다르다
  rival: {
    coat: ['#16284e', '#3563a8', '#86b8f2'], trim: '#cfe4ff', leather: '#141d38',
    leg: ['#2a2c40', '#5c6284'], boot: ['#161e3a', '#44589a'], glove: '#22305c',
    sleeve: ['#24427c', '#8ab4ee'], metal: ['#5c6476', '#aeb8c8', '#f4f8ff'],
    hair: ['#22242e', '#4c5064', '#98a0b8'], cloth: ['#1d5a4a', '#3aa888', '#9af0d2'], eye: '#3f5a9a',
    blade: ['#ffffff', '#cfd9e8', '#7e8ca8'], guard: ['#4a5a80', '#cfe0ff'], long: false,
  },
  // 대전의 봇. 2P와 같은 편 색에 눈가리개를 썼다
  bot: {
    coat: ['#1c2c44', '#47648c', '#a4c0de'], trim: '#8ff0ff', leather: '#141d2c',
    leg: ['#2a303c', '#64708a'], boot: ['#161e30', '#4a5c80'], glove: '#22304a',
    sleeve: ['#2c4464', '#9ab8d8'], metal: ['#5c6476', '#aeb8c8', '#f4f8ff'],
    hair: ['#3a4252', '#76839a', '#d4deec'], cloth: ['#0f5a78', '#22a6d0', '#a2f0ff'], eye: '#3f5a9a',
    blade: ['#ffffff', '#cfd9e8', '#7e8ca8'], guard: ['#3a5a80', '#a8ecff'], long: false, visor: '#5cf0ff',
  },
  // 관전하는 AI. 봇과 같은 눈가리개를 쓰고 1P의 주황이다
  ai: {
    coat: ['#4a2410', '#b8622a', '#ffb877'], trim: '#ffe08a', leather: '#2a1810',
    leg: ['#3a3430', '#85786c'], boot: ['#2e1c14', '#8a5638'], glove: '#4a2c1c',
    sleeve: ['#6e3a1c', '#eaa870'], metal: ['#5c6476', '#aeb8c8', '#f4f8ff'],
    hair: ['#4a403c', '#948680', '#eee2da'], cloth: ['#8a2a10', '#ff6a2a', '#ffc08a'], eye: '#a04a20',
    blade: ['#ffffff', '#cfd9e8', '#7e8ca8'], guard: ['#8a4a20', '#ffc98a'], long: false, visor: '#ffb52e',
  },
  // 연습 상대인 짚 허수아비. 자세는 사람과 같고 몸만 나무, 짚, 자루다. 목도리는 2P의 파랑이다
  dummy: {
    coat: ['#8f6130', '#d9ae6c', '#f6dfae'], trim: '#fff2dc', leather: '#6a4322',
    leg: ['#6b4324', '#9a6a38'], boot: ['#b98a34', '#f0c862'], glove: '#f0c862',
    sleeve: ['#6b4324', '#a87640'], metal: ['#6b4324', '#a87640', '#d9ae6c'],
    hair: ['#b98a34', '#f0c862', '#ffe9a0'], cloth: ['#153a86', '#2f7dff', '#a9ccff'], eye: '#3a2010',
    blade: ['#f7e2b4', '#dcb26c', '#96652f'], guard: ['#4e3118', '#b07c40'], long: false, straw: true,
  },
  adele: {
    coat: ['#141c44', '#2f468f', '#6f97ea'], trim: '#f2d58c', leather: '#1a2147',
    leg: ['#232c5a', '#4c61b0'], boot: ['#1a2147', '#8fa6e6'], glove: '#e8efff',
    sleeve: ['#2a3c80', '#8db0f6'], metal: ['#6a78a8', '#c6d4f4', '#ffffff'],
    hair: ['#7f98c8', '#cfe0f8', '#ffffff'], cloth: ['#274089', '#b9d2ff', '#ffffff'], eye: '#3d7ce0',
    blade: ['#ffffff', '#a8e2ff', '#3f86e8'], guard: ['#4a6fc0', '#e6f3ff'], long: true,
  },
};

export function playerGradients(lin, look) {
  return {
    coat: lin(-13, -16, 11, -42, ...look.coat),
    head: lin(-8, -46, 9, -62, '#e2a78e', '#ffe0cc', '#fff2e6'),
    locks: lin(-14, -50, 6, -72, ...look.hair),
    mantle: lin(-26, -8, -4, -46, ...look.cloth),
    plate: lin(-2, -36, 9, -46, ...look.metal),
  };
}

/** 손에 드는 검. 위를 향한다. 크게 그릴 때는 scale을 올려 흐려지지 않게 한다. */
export function makeBlade({ blade, guard, long }, scale = 1) {
  const c = makeCanvas(56 * scale, 200 * scale);
  const x = c.getContext('2d');
  x.scale(scale, scale);
  const m = 28;
  const half = long ? 9 : 11;
  // 날의 두 면: 왼쪽은 밝고 오른쪽은 어둡다
  const edge = (side) => {
    x.beginPath();
    x.moveTo(m, 2);
    x.quadraticCurveTo(m + side * (half + 1), 22, m + side * half, 44);
    x.lineTo(m + side * half * 0.8, 146);
    x.lineTo(m, 146);
    x.closePath();
  };
  x.fillStyle = x.strokeStyle = INK;
  x.lineWidth = 4;
  x.lineJoin = 'round';
  for (const side of [-1, 1]) {
    edge(side);
    x.stroke();
  }
  for (const [side, from, to] of [[-1, blade[0], blade[1]], [1, blade[1], blade[2]]]) {
    const g = x.createLinearGradient(0, 0, 0, 150);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    x.fillStyle = g;
    edge(side);
    x.fill();
  }
  x.fillStyle = 'rgba(20,30,64,.35)'; // 피홈
  x.fillRect(m - 1.5, 46, 3, 94);
  x.fillStyle = 'rgba(255,255,255,.9)';
  x.fillRect(m - half * 0.72, 40, 1.8, 84);
  // 코등이, 자루, 끝장식
  const g = x.createLinearGradient(6, 0, 50, 0);
  g.addColorStop(0, guard[0]);
  g.addColorStop(0.45, guard[1]);
  g.addColorStop(1, guard[0]);
  x.fillStyle = INK;
  x.fillRect(m - 5, 154, 10, 32);
  x.fillStyle = '#4a2a1e';
  x.fillRect(m - 3.5, 156, 7, 28);
  x.strokeStyle = 'rgba(255,220,170,.55)';
  x.lineWidth = 1.4;
  x.beginPath();
  for (let y = 159; y < 182; y += 6) {
    x.moveTo(m - 3.5, y + 3);
    x.lineTo(m + 3.5, y);
  }
  x.stroke();
  x.fillStyle = g;
  x.strokeStyle = INK;
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(3, long ? 134 : 141);
  x.quadraticCurveTo(m, 156, 53, long ? 134 : 141);
  x.quadraticCurveTo(48, 158, m, 160);
  x.quadraticCurveTo(8, 158, 3, long ? 134 : 141);
  x.fill();
  x.stroke();
  x.beginPath();
  x.arc(m, 189, 6, 0, TAU);
  x.fill();
  x.stroke();
  x.fillStyle = long ? '#62d0ff' : '#e0303f';
  x.beginPath();
  x.arc(m, 151, 4.2, 0, TAU);
  x.fill();
  x.fillStyle = 'rgba(255,255,255,.8)';
  x.beginPath();
  x.arc(m - 1.2, 149.6, 1.4, 0, TAU);
  x.fill();
  return c;
}

/** 어두운 테두리를 두른 도형: 테두리를 먼저 긋고 그 위를 칠한다 */
function solid(ctx, fill, path, line = 2.4) {
  ctx.beginPath();
  path();
  ctx.strokeStyle = INK;
  ctx.lineWidth = line;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
}

/** 반투명한 몸을 불투명하게 먼저 그려 두는 캔버스와, 거기에 그려진 그림 */
const REACH = 118; // 몸 가운데에서 칼끝까지 들어가는 반지름
const MID = 45; // 발에서 몸 가운데까지
let layer = null;
let drawn = {};

export function playerFigure(r, p, x, y, alpha) {
  if (alpha >= 1) {
    paintFigure(r, p, x, y);
    return;
  }
  if (!(alpha > 0)) return;
  // 겹친 외곽선이 비치지 않게 한 장으로 그린 뒤 한 번에 얹는다. 화면과 같은 배율이라 흐려지지 않는다
  const { ctx, f } = r;
  const { a, b, c, d, e, f: g } = ctx.getTransform();
  const half = Math.ceil(REACH * Math.max(Math.hypot(a, b), Math.hypot(c, d)));
  const size = half * 2;
  const same = drawn.r === r && drawn.p === p && drawn.f === f && drawn.a === a && drawn.b === b && drawn.c === c && drawn.d === d;
  if (!same) {
    layer ??= makeCanvas(size, size);
    if (layer.width < size) layer.width = layer.height = size;
    const own = layer.getContext('2d');
    own.setTransform(1, 0, 0, 1, 0, 0);
    own.clearRect(0, 0, layer.width, layer.height);
    own.setTransform(a, b, c, d, half + c * MID, half + d * MID);
    r.ctx = own;
    try {
      paintFigure(r, p, 0, 0);
    } finally {
      r.ctx = ctx;
    }
    drawn = { r, p, f, a, b, c, d };
  }
  const left = Math.round(a * x + c * (y - MID) + e) - half;
  const top = Math.round(b * x + d * (y - MID) + g) - half;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.drawImage(layer, 0, 0, size, size, left, top, size, size);
  ctx.restore();
}

function paintFigure(r, p, x, y) {
  const { ctx, f, look } = r;
  const stunned = p.stun > 0;
  const act = p.act;
  const pose = p.pose ?? (p.crouching ? CROUCH : bodyPose(r, p)); // 포스터는 자세를 직접 정한다
  const swing = act && swingPose(r, act, pose);
  const flow = clamp(-p.vx * p.facing * 0.03, -18, 8);
  const lift = p.grounded ? 0 : clamp(p.vy * 0.045, -30, 8);
  const parts = look.straw ? STRAW : CLOTHED;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(p.facing < 0 ? -1 : 1, 1);
  // 묶이면 쓰러지지 않고 선 채로 버둥거린다
  if (r.tied && stunned) ctx.rotate(Math.sin(f * 0.5) * 0.05);
  else if (p.fallen > 0) {
    // 발을 축으로 뒤로 눕고, 몸의 가운데가 제자리에 오게 한다
    ctx.translate(34 * p.fallen, -11 * p.fallen);
    ctx.rotate((-Math.PI / 2) * p.fallen);
  } else if (p.rolling > 0) {
    ctx.translate(0, -20);
    ctx.rotate(-TAU * p.rolling);
    ctx.translate(0, 20);
  } else if (stunned) ctx.rotate(-0.28);
  const lean = stunned ? 0 : pose.lean + (swing?.lean ?? 0);
  ctx.rotate(lean);
  ctx.scale(pose.sx, pose.sy);
  ctx.globalAlpha = 1;
  ctx.lineJoin = 'round';

  // 엎드리면 상체와 머리를 다리 쪽으로 내린다
  const [dx, dy] = p.crouching ? [5, 13] : [0, pose.bob ?? 0];
  const breath = p.grounded && !act ? Math.sin(f * 0.07) * 0.6 : 0;
  const at = (ox, oy, paint) => {
    ctx.save();
    ctx.translate(ox, oy);
    paint();
    ctx.restore();
  };
  at(dx, dy, () => {
    if (look.long) {
      cape(r, flow, lift);
      longHair(r, flow, lift);
    } else {
      scarf(r, flow, lift);
    }
    const free = swing ? swing.free : pose.free;
    if (!stunned) parts.sleeve(r, -6, -40, free[0], free[1] + breath, true);
  });
  ctx.save();
  if (p.grounded && lean) {
    // 몸을 기울여도 발은 바닥에 붙어 있다
    ctx.scale(1 / pose.sx, 1 / pose.sy);
    ctx.rotate(-lean);
    ctx.scale(pose.sx, pose.sy);
  }
  parts.legs(r, pose.legs);
  ctx.restore();
  at(dx, dy, () => parts.body(r, flow, p.crouching));

  let hand = pose.hand;
  if (swing) hand = swing.hand;
  else if (stunned) hand = r.tied ? [8, -30, 2.0] : [12, -20, 2.2];
  at(dx, dy, () => {
    ctx.save();
    ctx.translate(hand[0], hand[1] + breath);
    ctx.rotate(hand[2]);
    ctx.drawImage(r.bladeImg, -8.4, -52, 16.8, 60);
    ctx.restore();
    parts.sleeve(r, 5, -40, hand[0], hand[1] + breath, false);
    parts.pauldron?.(r);
  });
  at(dx + (p.crouching ? 3 : 0), dy + breath * 0.7 + (p.crouching ? 5 : 0), () => parts.face(r, flow, stunned || p.wince, p.fierce));
  ctx.restore();
}

/** 엎드린 자세. 키 35 안에 들어오게 몸을 접는다 */
const CROUCH = {
  legs: [[-15, -9, -19, -3], [15, -12, 11, -3]], hand: [19, -27, 1.35], free: [-10, -22], sx: 1.02, sy: 0.64, lean: 0,
};

function legs({ ctx, look }, all) {
  all.forEach(([kx, ky, fx, fy], k) => {
    const hx = k ? 5 : -5;
    const shin = Math.atan2(fy - ky, fx - kx);
    const [tx, ty] = [Math.cos(shin - Math.PI / 2), Math.sin(shin - Math.PI / 2)]; // 발끝 방향
    const [bx, by] = [mix(kx, fx, 0.3), mix(ky, fy, 0.3)];
    solid(ctx, look.leg[k], () => {
      taper(ctx, hx, -20, 9, kx, ky, 7.4);
      taper(ctx, kx, ky, 7.4, bx, by, 6.4);
    });
    solid(ctx, look.boot[k], () => {
      taper(ctx, bx, by, 7.6, fx, fy, 6.2);
      taper(ctx, fx, fy, 6.2, fx + tx * 5.5, fy + ty * 5.5 + 0.6, 4.6);
    });
    // 접힌 장화 목
    ctx.strokeStyle = look.trim;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx - tx * 3.6, by - ty * 3.6);
    ctx.lineTo(bx + tx * 3.6, by + ty * 3.6);
    ctx.stroke();
  });
}

function body({ ctx, grad, look, f }, flow, crouching) {
  const h = flow * 0.22 + Math.sin(f * 0.1) * 0.5;
  const low = crouching ? -7 : 0; // 접으면 옷자락이 말려 올라간다
  solid(ctx, grad.coat, () => {
    ctx.moveTo(-7.5, -45);
    ctx.quadraticCurveTo(-11.5, -37, -9, -29);
    ctx.quadraticCurveTo(-13, -22, -15 + h, -12.5 + low);
    ctx.quadraticCurveTo(-8 + h, -15 + low, -2 + h * 0.6, -12 + low);
    ctx.lineTo(1.5, -20);
    ctx.lineTo(5 + h * 0.3, -11.5 + low);
    ctx.quadraticCurveTo(10, -14.5 + low, 14.5 + h * 0.3, -13 + low);
    ctx.quadraticCurveTo(12.5, -22, 9, -29);
    ctx.quadraticCurveTo(12, -37, 8.5, -45);
    ctx.quadraticCurveTo(0, -48, -7.5, -45);
    ctx.closePath();
  });
  // 등 쪽 그늘과 옷자락의 단
  ctx.fillStyle = 'rgba(14,8,26,.35)';
  ctx.beginPath();
  ctx.moveTo(-7.5, -45);
  ctx.quadraticCurveTo(-11.5, -37, -9, -29);
  ctx.quadraticCurveTo(-13, -22, -15 + h, -12.5 + low);
  ctx.lineTo(-8 + h, -14.5 + low);
  ctx.quadraticCurveTo(-5, -30, -4, -45);
  ctx.fill();
  ctx.strokeStyle = look.trim;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-14 + h, -14.6 + low);
  ctx.quadraticCurveTo(-8 + h, -17 + low, -2.4 + h * 0.6, -14.4 + low);
  ctx.moveTo(5 + h * 0.3, -14 + low);
  ctx.quadraticCurveTo(10, -16.6 + low, 14 + h * 0.3, -15.2 + low);
  ctx.moveTo(3.5, -45);
  ctx.lineTo(2, -21);
  ctx.stroke();
  if (look.long) {
    // 금빛 깃과 푸른 보석
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-6, -44);
    ctx.quadraticCurveTo(0, -37, 4, -38);
    ctx.quadraticCurveTo(7, -40, 8, -44);
    ctx.stroke();
    solid(ctx, '#74d6ff', () => ctx.arc(4, -37.4, 1.9, 0, TAU), 1.4);
  } else {
    // 어깨에서 허리로 가로지르는 가죽끈
    ctx.strokeStyle = look.leather;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-7, -42);
    ctx.quadraticCurveTo(1, -38, 8.6, -31);
    ctx.stroke();
  }
  // 허리띠, 버클, 주머니
  ctx.strokeStyle = look.leather;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-9.6, -28.4);
  ctx.quadraticCurveTo(0, -26, 9.6, -28.4);
  ctx.stroke();
  solid(ctx, look.leather, () => {
    ctx.moveTo(-9.4, -27);
    ctx.lineTo(-4.4, -26.4);
    ctx.quadraticCurveTo(-4.2, -21, -7, -21);
    ctx.quadraticCurveTo(-10, -21.4, -9.4, -27);
  }, 1.2);
  solid(ctx, look.trim, () => ctx.rect(0.6, -29.6, 4.6, 4.8), 1.2);
  ctx.fillStyle = look.leather;
  ctx.fillRect(2.1, -28.2, 1.7, 2);
}

/** 소매와 장갑. far는 몸 뒤의 팔 */
function sleeve({ ctx, look }, x0, y0, x1, y1, far) {
  const [mx, my] = elbow(x0, y0, x1, y1);
  const [gx, gy] = [mix(mx, x1, 0.45), mix(my, y1, 0.45)];
  solid(ctx, look.sleeve[far ? 0 : 1], () => {
    taper(ctx, x0, y0, 7.4, mx, my, 6);
    taper(ctx, mx, my, 6, gx, gy, 5.4);
  }, 2);
  if (!far) {
    // 팔 아래쪽 그늘
    ctx.strokeStyle = 'rgba(30,14,30,.35)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x0 - 1, y0 + 3);
    ctx.lineTo(mx, my + 2);
    ctx.lineTo(gx, gy + 1.8);
    ctx.stroke();
  }
  solid(ctx, look.glove, () => {
    taper(ctx, gx, gy, 6.4, x1, y1, 5);
    ctx.moveTo(x1 + 3.2, y1);
    ctx.arc(x1, y1, 3.2, 0, TAU);
  }, 1.8);
}

/** 앞쪽 어깨를 덮는 쇠판 */
function pauldron({ ctx, grad, look }) {
  for (const [x, y, rx, ry] of [[5.6, -36.6, 5, 3.4], [4.8, -40.6, 6.2, 4.8]]) {
    solid(ctx, grad.plate, () => ctx.ellipse(x, y, rx, ry, 0.25, 0, TAU), 1.8);
  }
  ctx.strokeStyle = look.trim;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.ellipse(4.8, -40.6, 5, 3.6, 0.25, 0.2, 2.9);
  ctx.stroke();
}

function face({ ctx, grad, look, f }, flow, stunned, fierce) {
  // 뒷머리
  const spikes = look.long
    ? [[-9, -62, -19, -60, -19, -50, -17 + flow * 0.3, -42]]
    : [[-7, -64, -17, -66, -20, -62, -22, -57], [-8, -58, -16, -58, -19, -54, -20, -49], [-6, -54, -12, -52, -14, -49, -14, -44]];
  solid(ctx, look.hair[0], () => {
    ctx.moveTo(12, -60);
    ctx.arc(-1, -59, 13, 0, TAU);
    for (const s of spikes) ribbon(ctx, s, 13, 9);
  }, 2);
  // 얼굴과 귀
  solid(ctx, grad.head, () => {
    ctx.moveTo(-7, -60);
    ctx.quadraticCurveTo(-8, -48, 1, -45.4);
    ctx.quadraticCurveTo(5, -44, 8.5, -46);
    ctx.quadraticCurveTo(13.4, -50, 12.8, -60);
    ctx.closePath();
  }, 1.8);
  ctx.fillStyle = 'rgba(255,120,110,.4)';
  ctx.beginPath();
  ctx.ellipse(0.4, -49.4, 2.4, 1.3, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#8a3f3a';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(5.2, -47.8);
  ctx.quadraticCurveTo(6.8, stunned || fierce ? -48.8 : -46.9, 8.4, -47.9);
  ctx.stroke();
  // 눈: 눈동자와 빛, 윗눈썹
  const blink = f % 210 < 6;
  for (const [x, w] of [[2.6, 1.9], [9.6, 1.6]]) {
    ctx.strokeStyle = '#1a1024';
    if (stunned || blink) {
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x - w, -52.6);
      if (stunned) ctx.lineTo(x + w, -51.6);
      else ctx.quadraticCurveTo(x, -51, x + w, -52.6);
      if (stunned) ctx.lineTo(x - w, -50.4);
      ctx.stroke();
      continue;
    }
    ctx.fillStyle = '#1a1024';
    ctx.beginPath();
    ctx.ellipse(x, -52.4, w, 3.3, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = look.eye;
    ctx.beginPath();
    ctx.ellipse(x, -51.2, w * 0.72, 1.7, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x + 0.5, -53.8, 0.95, 0, TAU);
    ctx.fill();
  }
  // 눈썹
  ctx.strokeStyle = look.hair[0];
  ctx.lineWidth = fierce ? 1.9 : 1.2;
  const low = fierce ? 1.9 : 0; // 눈썹을 눈 위까지 내려 노려보게 한다
  ctx.beginPath();
  ctx.moveTo(0.2, -57.6 + low * 0.3);
  ctx.lineTo(4.6 + low * 0.3, -56.2 + low);
  ctx.moveTo(8 - low * 0.2, -56.2 + low);
  ctx.lineTo(11.4, -57.2 + low * 0.3);
  ctx.stroke();
  if (look.visor) {
    solid(ctx, '#131b2a', () => {
      ctx.moveTo(-7, -57.4);
      ctx.lineTo(14.6, -56.6);
      ctx.lineTo(13.6, -48.8);
      ctx.lineTo(3, -48.2);
      ctx.lineTo(-7, -52);
      ctx.closePath();
    }, 1.8);
    const low = stunned || blink ? -53 : -51.1; // 눈을 감거나 맞으면 빛이 가늘어진다
    ctx.fillStyle = look.visor;
    ctx.beginPath();
    for (const [x, y] of [[-1, -54.4], [13, -54], [12.6, low - 0.1], [3, low]]) ctx.lineTo(x, y);
    ctx.fill();
  }
  // 앞머리: 끝이 뾰족한 가닥
  solid(ctx, grad.locks, () => {
    ctx.moveTo(13.6, -57);
    ctx.quadraticCurveTo(15, -71, 1, -73);
    ctx.quadraticCurveTo(-14, -74, -14.6, -58);
    ctx.quadraticCurveTo(-14.4, -52, -11.6, -47.6);
    ctx.quadraticCurveTo(-9.6, -51, -7.4, -58);
    ctx.quadraticCurveTo(-5.6, -55, -4.4, -53.2);
    ctx.quadraticCurveTo(-3, -56, -1.4, -61);
    ctx.quadraticCurveTo(1.4, -58, 4.6, -56.4);
    ctx.quadraticCurveTo(5, -59, 5.4, -62);
    ctx.quadraticCurveTo(8, -58, 13.6, -57);
    if (!look.long) for (const s of [[-3, -71, -6, -75, -10, -77, -14, -77], [3, -71, 2, -76, -1, -79, -5, -80]]) ribbon(ctx, s, 7, 5);
  }, 1.8);
  // 머릿결
  ctx.fillStyle = look.long ? 'rgba(120,150,214,.55)' : 'rgba(255,214,150,.6)';
  ctx.beginPath();
  ribbon(ctx, [10, -66, 4, -71, -5, -71, -11, -63], 0.5, 2.4);
  ribbon(ctx, [6, -63, 1, -66, -5, -65, -8, -59], 0.5, 1.4);
  ctx.fill();
  if (look.long) {
    // 푸른 리본
    solid(ctx, '#3f6fe0', () => {
      ribbon(ctx, [-9, -66, -15, -74, -20, -72, -21 + flow * 0.2, -66], 4, 6);
      ribbon(ctx, [-9, -66, -15, -64, -18, -60, -20 + flow * 0.3, -54], 4, 4);
    }, 1.4);
    solid(ctx, look.trim, () => ctx.arc(-9, -66, 2.2, 0, TAU), 1.2);
  }
}

const CLOTHED = { legs, body, sleeve, pauldron, face };

// ── 짚 허수아비 ──

/** (x, y)에서 a 쪽으로 퍼지는 짚 다발 */
function straws(ctx, x, y, a, n, long = 11) {
  for (let i = 0; i < n; i++) {
    const b = a + (i - (n - 1) / 2) * 0.3;
    const at = (d) => [x + Math.cos(b) * d, y + Math.sin(b) * d];
    ribbon(ctx, [x, y, ...at(long * 0.3), ...at(long * 0.6), ...at(long * (i % 2 ? 0.86 : 1))], 2.6, 2.8);
  }
}

const STRAW = {
  /** 나무 막대 다리. 발 대신 짚 다발이 바닥을 쓴다 */
  legs({ ctx, look }, all) {
    all.forEach(([kx, ky, fx, fy], k) => {
      solid(ctx, look.leg[k], () => {
        taper(ctx, k ? 5 : -5, -20, 6, kx, ky, 5.4);
        taper(ctx, kx, ky, 5.4, fx, fy, 4.6);
      });
      solid(ctx, look.boot[k], () => straws(ctx, mix(kx, fx, 0.55), mix(ky, fy, 0.55), Math.atan2(fy - ky, fx - kx), 5, 9), 1.8);
    });
  },
  /** 과녁을 그린 자루 */
  body({ ctx, grad, look, f }, flow, crouching) {
    const h = flow * 0.2 + Math.sin(f * 0.1) * 0.6;
    const low = crouching ? -7 : 0;
    solid(ctx, look.hair[1], () => { for (const x of [-10, -3.5, 3.5, 10]) straws(ctx, x + h * 0.6, -18 + low, Math.PI / 2 - x * 0.03, 3, 9); }, 1.8);
    solid(ctx, grad.coat, () => {
      ctx.moveTo(-8, -45);
      ctx.quadraticCurveTo(-15, -31, -13 + h, -16 + low);
      ctx.quadraticCurveTo(h, -11 + low, 13 + h, -16 + low);
      ctx.quadraticCurveTo(15, -31, 8, -45);
      ctx.quadraticCurveTo(0, -48, -8, -45);
      ctx.closePath();
    });
    for (const [r, c] of [[8.6, '#d83a3a'], [5.7, look.trim], [2.8, '#d83a3a']]) solid(ctx, c, () => ctx.ellipse(2, -29 + low * 0.4, r, r * (crouching ? 0.8 : 1), 0, 0, TAU), 0.9);
  },
  /** 막대 팔과 손목에 묶은 짚. 칼을 든 팔이 몸에 묻히지 않게 밝다 */
  sleeve({ ctx, look }, x0, y0, x1, y1, far) {
    const [mx, my] = elbow(x0, y0, x1, y1);
    solid(ctx, look.sleeve[far ? 0 : 1], () => {
      taper(ctx, x0, y0, 5.6, mx, my, 5);
      taper(ctx, mx, my, 5, x1, y1, 4.6);
    }, 2);
    solid(ctx, far ? look.hair[0] : look.glove, () => straws(ctx, mix(mx, x1, 0.6), mix(my, y1, 0.6), Math.atan2(y1 - my, x1 - mx), 5), 1.8);
    solid(ctx, look.leather, () => ctx.arc(mix(mx, x1, 0.62), mix(my, y1, 0.62), 2.9, 0, TAU), 1.4);
  },
  /** 자루 머리. 눈은 단추를 떼어 낸 실밥이다 */
  face({ ctx, grad, look, f }, flow, stunned, fierce) {
    const sway = flow * 0.15 + Math.sin(f * 0.1) * 0.05;
    solid(ctx, look.hair[1], () => straws(ctx, -1, -71, -Math.PI / 2 - 0.25 + sway, 6, 13), 1.8);
    solid(ctx, grad.coat, () => {
      ctx.moveTo(-5, -45);
      ctx.bezierCurveTo(-18, -50, -17, -75, -1, -75);
      ctx.bezierCurveTo(16, -75, 18, -51, 7, -45);
      ctx.closePath();
    });
    ctx.fillStyle = 'rgba(90,50,20,.28)';
    ctx.beginPath();
    ctx.moveTo(-5, -45);
    ctx.bezierCurveTo(-18, -50, -17, -75, -1, -75);
    ctx.quadraticCurveTo(-13, -62, -5, -45);
    ctx.fill();
    solid(ctx, look.leather, () => taper(ctx, -5.6, -45.6, 3.2, 7.4, -45.6, 3.2), 1.5);
    ctx.strokeStyle = look.eye;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    for (const x of [1.6, 9.4]) {
      for (const way of [-1, 1]) {
        ctx.moveTo(x - 2.1, -59.6 - way * 2.3);
        ctx.lineTo(x + 2.1, -59.6 + way * 2.3);
      }
    }
    if (fierce) for (const [x, way] of [[1.6, 1], [9.4, -1]]) {
      ctx.moveTo(x - 3.4, -64.6 - way);
      ctx.lineTo(x + 3.2, -64.6 + way);
    }
    // 꿰맨 입
    const sag = stunned ? 2.4 : fierce ? -1.4 : 0.8;
    ctx.moveTo(-0.6, -52);
    ctx.quadraticCurveTo(5.4, -52 + sag * 1.6, 11, -52);
    for (const x of [1.4, 5.2, 9]) {
      ctx.moveTo(x, -53.6 + sag * 0.6);
      ctx.lineTo(x + 0.2, -50.4 + sag * 0.6);
    }
    ctx.stroke();
  },
};

/** 등 뒤로 흐르는 긴 머리 */
function longHair({ ctx, grad, look, f }, flow, lift) {
  const wave = (k) => Math.sin(f * 0.1 + k) * 2;
  const locks = [[-26, -24, 11], [-20, -17, 11], [-13, -22, 9]].map(([x, y, w], k) => [
    [-7, -64, -20 + k * 3, -58, -17 + k * 2 + flow * 0.3, -40, x + flow * 0.9 + wave(k), y + lift * 0.7 + wave(k + 2) * 0.5], w,
  ]);
  solid(ctx, look.hair[1], () => locks.forEach(([s, w]) => ribbon(ctx, s, 10, w)), 2);
  ctx.fillStyle = grad.locks;
  ctx.beginPath();
  locks.forEach(([s, w]) => ribbon(ctx, s, 6, w * 0.5));
  ctx.fill();
}

/** 짧은 망토. 안감은 어둡고 겉은 밝다 */
function cape({ ctx, grad, look, f }, flow, lift) {
  const s = Math.sin(f * 0.1) * 2;
  const [ex, ey] = [-23 + flow + s, -9 + lift];
  solid(ctx, grad.mantle, () => {
    ctx.moveTo(4, -45);
    ctx.quadraticCurveTo(-15 + flow * 0.4, -38, ex, ey);
    ctx.quadraticCurveTo(ex + 6, ey - 4, ex + 9, ey + 2);
    ctx.quadraticCurveTo(ex + 13, ey - 4, -5 + flow * 0.4, -10 + lift * 0.6);
    ctx.lineTo(4, -32);
    ctx.closePath();
  }, 2);
  ctx.fillStyle = 'rgba(40,66,140,.45)';
  ctx.beginPath();
  ribbon(ctx, [-3, -43, -10 + flow * 0.4, -34, -12 + flow * 0.7, -22, ex + 9, ey + 1], 1, 4);
  ribbon(ctx, [1, -42, -4, -32, -5 + flow * 0.4, -22, -7 + flow * 0.5, -11 + lift * 0.7], 1, 4);
  ctx.fill();
  ctx.strokeStyle = look.trim;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(ex + 1, ey - 2);
  ctx.quadraticCurveTo(ex + 6, ey - 6, ex + 9, ey);
  ctx.stroke();
}

/** 목에 감고 뒤로 날리는 목도리 */
function scarf({ ctx, grad, look, f }, flow, lift) {
  const wave = (k) => Math.sin(f * 0.15 + k) * 3;
  const tail = (k) => [
    -2, -44, -12, -47 + wave(k), -18 + flow * 0.7, -38 + lift * 0.5 + wave(k + 1), -29 + k * 5 + flow * 1.2, -34 + k * 9 + lift + wave(k + 2),
  ];
  solid(ctx, look.cloth[0], () => ribbon(ctx, tail(1), 5, 8), 2);
  solid(ctx, grad.mantle, () => ribbon(ctx, tail(0), 6, 8.5), 2);
  ctx.fillStyle = look.cloth[2];
  ctx.beginPath();
  ribbon(ctx, tail(0), 1, 1.8);
  ctx.fill();
}

/** 두 걸음(한 바퀴)에 나아가는 거리 */
const STRIDE = 50;

/**
 * 서 있거나 걷는 자세. 때가 아니라 자리로 다리를 움직여, 디딘 발이 어느 속도에서도 바닥에서 밀리지 않는다.
 * 뒤로 걸으면 저절로 거꾸로 돈다.
 */
function walkPose(p) {
  const go = p.stun > 0 ? 0 : smooth(clamp((Math.abs(p.vx) - 10) / 70)); // 0은 선 자세
  const turn = (p.x * p.facing) / STRIDE;
  const leg = (x, shift) => {
    const t = turn + shift - Math.floor(turn + shift);
    // 앞 절반은 디딘 채 뒤로 밀리고, 뒤 절반은 들어서 앞으로 옮긴다
    const u = t * 2 - 1;
    const at = t < 0.5 ? 1 - t * 4 : -Math.cos(Math.PI * u);
    const up = t < 0.5 ? 0 : Math.sin(Math.PI * u);
    return [x + go * (at * 7 + up * 3), -13 - go * up * 3, x + go * at * (STRIDE / 4), -4 - go * up * 6];
  };
  const swing = Math.cos(turn * TAU) * go; // 팔은 다리와 반대로 흔든다
  return {
    legs: [leg(mix(-6, -3, go), 0.5), leg(mix(6, 3, go), 0)],
    hand: [15 - swing * 2, -29 - Math.abs(swing) * 0.6, 0.9 + swing * 0.06], free: [-12 + swing * 6, -27],
    sx: 1, sy: 1, lean: 0.05 * go * Math.sign(p.vx * p.facing),
    bob: -0.9 * go * (1 - Math.cos(turn * TAU * 2)),
  };
}

/**
 * 점프 상태에 따른 자세.
 * legs: 다리마다 [무릎x, 무릎y, 발x, 발y], hand/free: 검을 든 손과 빈손, sx/sy: 늘어남,
 * bob: 상체의 오르내림
 */
export function bodyPose(r, p) {
  const { f } = r;
  if (p.grounded) {
    const landed = f - r.landedAt;
    if (landed < 9) {
      const q = 1 - landed / 9; // 무릎을 굽히며 착지
      return { legs: [[-14, -14, -11, -3], [14, -14, 11, -3]], hand: [19, -24, 1.5], free: [-17, -26], sx: 1 + 0.16 * q, sy: 1 - 0.24 * q, lean: 0.1 * q };
    }
    if (p.dash_left > 0) {
      const way = Math.sign(p.dash_vx || p.facing) * p.facing; // 뒤로 대시하면 뒤로 기운다
      return { legs: [[-13, -13, -20, -5], [13, -15, 17, -4]], hand: [16, -30, 1.1], free: [-17, -31], sx: 1, sy: 1, lean: 0.16 * way };
    }
    return walkPose(p);
  }
  if (f - r.upAt < 24 && p.vy > 0) {
    return { legs: [[-4, -12, -6, 3], [3, -12, 1, 1]], hand: [9, -64, 0.05], free: [-13, -24], sx: 0.9, sy: 1.12, lean: 0 };
  }
  if (f - r.flashAt < 26 && Math.abs(p.vx) > 300) {
    return { legs: [[-14, -19, -29, -17], [-3, -15, -18, -9]], hand: [18, -44, 1.25], free: [-19, -40], sx: 1.06, sy: 0.97, lean: 0.42 };
  }
  if (f - r.tookOffAt < 5) {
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

/** 시전 중의 두 손과 상체: 뒤로 당김 → 휘두름 → 잠깐 멈췄다가 원래 자세로. 자주 되풀이되므로 발은 그대로 둔다. */
export function swingPose(r, { skill, phase, left }, { hand, free }) {
  const def = r.cls.skills[skill];
  const back = [-13, -52, -1.25];
  const front = [21, -32, 1.95]; // 몸이 기울어도 칼끝이 바닥 위에 있다
  const tucked = [6, -30];
  const thrown = [-15, -32];
  const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
  const done = (total) => clamp(1 - left / Math.max(1, total));
  if (phase === 'startup') {
    const t = easeOut(done(def.startup));
    return { hand: blend(hand, back, t), free: blend(free, tucked, t), lean: -0.08 * t };
  }
  if (phase === 'active') {
    const t = easeOut(clamp((def.active - left + 1) / Math.min(5, Math.max(1, def.active))));
    return { hand: blend(back, front, t), free: blend(tucked, thrown, t), lean: mix(-0.08, 0.12, t) };
  }
  const t = smooth(clamp((done(def.recovery) - 0.3) / 0.7));
  return { hand: blend(front, hand, t), free: blend(thrown, free, t), lean: 0.12 * (1 - t) };
}
