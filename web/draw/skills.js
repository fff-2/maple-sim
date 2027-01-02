// 스킬 효과. 참격, 섬광, 수정, 마법진을 시작할 때 한 번 그려 두고, 전투 중에는 그 그림을 돌리고 늘려 찍는다.
import { clamp, easeOut, FLOOR, hash, makeCanvas, mix, sy, TAU } from './kit.js';

const ETHER = '#9fdcff';
/** 색마다 [어두운 꼬리, 중심 색, 밝은 결] */
export const PALETTES = {
  gold: ['#7a3410', '#f0a03c', '#ffe6ac'],
  ether: ['#12358f', '#3d8dff', '#b8e8ff'],
  blood: ['#4a0416', '#d0182f', '#ff9a84'],
  rose: ['#54186a', '#cf66e2', '#ffd6f6'],
  steel: ['#2b3350', '#aebbd6', '#f4f8ff'], // 기본 캐릭터의 검
  spirit: ['#3a4468', '#b9c4e6', '#f4f7ff'], // 부활한 몸을 감싼 은빛
  // 적의 공격
  azure: ['#10308f', '#3f86ff', '#d4e8ff'],
  violet: ['#3a0f74', '#a24bff', '#f0d4ff'],
  venom: ['#2f4208', '#9cc42c', '#f2ffb0'],
  green: ['#0a2c20', '#2d9c69', '#bfe4c9'],
  purple: ['#220d48', '#7f47c8', '#d6c0ea'],
};

// ── 미리 그려 두는 그림 ──

/** 휘어진 띠 하나. 굵기는 profile(0~1)을 따르고 바깥 선은 반지름 r에 붙는다. */
function band(x, r, from, to, width, profile) {
  const n = 30;
  x.beginPath();
  x.arc(0, 0, r, from, to);
  for (let i = n; i >= 0; i--) {
    const q = mix(from, to, i / n);
    const d = r - width * profile(i / n);
    x.lineTo(Math.cos(q) * d, Math.sin(q) * d);
  }
  x.closePath();
  x.fill();
}

/** 베기: 꼬리는 결이 갈라지고 머리로 갈수록 두껍고 밝다. 반지름 250, 머리의 각도는 HEAD. */
const HEAD = 1.4;
const heavyHead = (p) => p ** 1.3 * Math.sqrt(1 - p ** 8);
const even = (p) => Math.sin(p * Math.PI);

function paintSlash(x, [dark, mid, light], profile, from, to) {
  x.translate(256, 256);
  const lay = (color, alpha, ...args) => {
    x.fillStyle = color;
    x.globalAlpha = alpha;
    band(x, ...args, profile);
  };
  lay(dark, 0.6, 250, from, to, 128);
  lay(mid, 0.45, 250, from + 0.25, to, 86);
  for (let k = 0; k < 74; k++) {
    const u = hash(k + 1);
    const start = from + hash(k + 100) * (to - from) * 0.55;
    const end = to - u * 0.3 - hash(k + 200) * 0.12;
    lay(k % 3 ? mid : light, 0.22 + 0.5 * hash(k + 400), 249 - u * u * 122, start, end, 1.5 + hash(k + 300) * 8 * (1 - u * 0.4));
  }
  lay(light, 0.95, 250, from + 0.4, to, 17);
  lay('#ffffff', 1, 250, from + 0.8, to, 9);
}

/** 곧게 그은 한 줄기 섬광. 512x64 */
function paintCut(x, [dark, mid, light]) {
  const line = (color, alpha, w, dy = 0, a = 0, b = 512) => {
    x.fillStyle = color;
    x.globalAlpha = alpha;
    x.beginPath();
    x.moveTo(a, 32 + dy);
    x.quadraticCurveTo(mix(a, b, 0.55), 32 + dy - w, b, 32 + dy * 0.4);
    x.quadraticCurveTo(mix(a, b, 0.55), 32 + dy + w, a, 32 + dy);
    x.fill();
  };
  line(dark, 0.55, 30);
  line(mid, 0.6, 18);
  for (let k = 0; k < 9; k++) line(k % 2 ? mid : light, 0.6, 2.4, (hash(k) - 0.5) * 34, hash(k + 9) * 190, 320 + hash(k + 20) * 190);
  line(light, 0.9, 8);
  line('#ffffff', 1, 4);
}

/** 바닥에서 솟는 수정. 96x256, 끝이 위 */
function paintSpike(x, [dark, mid, light]) {
  const shard = (cx, w, h, lean) => {
    const tip = [cx + lean, 256 - h];
    for (const [side, color] of [[-1, light], [1, mid]]) {
      x.fillStyle = color;
      x.beginPath();
      x.moveTo(...tip);
      x.lineTo(cx + side * w, 256 - h * 0.62);
      x.lineTo(cx + side * w * 0.7, 256);
      x.lineTo(cx, 256);
      x.closePath();
      x.fill();
    }
    x.strokeStyle = '#ffffff';
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(...tip);
    x.lineTo(cx - w * 0.12, 256 - h * 0.55);
    x.lineTo(cx, 256);
    x.stroke();
    x.fillStyle = dark;
    x.globalAlpha = 0.4;
    x.beginPath();
    x.moveTo(cx + w, 256 - h * 0.62);
    x.lineTo(cx + w * 0.3, 256 - h * 0.4);
    x.lineTo(cx + w * 0.7, 256);
    x.fill();
    x.globalAlpha = 1;
  };
  shard(26, 12, 128, -14);
  shard(72, 11, 104, 15);
  shard(48, 17, 246, 3);
  x.globalCompositeOperation = 'destination-in';
  const g = x.createLinearGradient(0, 90, 0, 256);
  g.addColorStop(0, '#000');
  g.addColorStop(1, 'rgba(0,0,0,.1)');
  x.fillStyle = g;
  x.fillRect(0, 0, 96, 256);
}

/** 마법진. 512x512 */
function paintSigil(x, [, mid, light]) {
  x.translate(256, 256);
  const both = (path) => {
    for (const [color, w, a] of [[mid, 9, 0.4], [light, 2.6, 1]]) {
      x.strokeStyle = color;
      x.lineWidth = w;
      x.globalAlpha = a;
      x.beginPath();
      path();
      x.stroke();
    }
  };
  for (const r of [248, 206, 122]) both(() => x.arc(0, 0, r, 0, TAU));
  both(() => {
    for (const turn of [0, Math.PI / 3]) {
      for (let k = 0; k <= 3; k++) {
        const q = turn + (k / 3) * TAU;
        x[k ? 'lineTo' : 'moveTo'](Math.cos(q) * 206, Math.sin(q) * 206);
      }
    }
  });
  // 두 고리 사이의 룬
  both(() => {
    for (let k = 0; k < 24; k++) {
      const q = (k / 24) * TAU;
      const p = (u, v) => [Math.cos(q + u) * v, Math.sin(q + u) * v];
      x.moveTo(...p(-0.05, 216));
      x.lineTo(...p(-0.05 + hash(k) * 0.1, 238));
      x.lineTo(...p(0.05, 218 + hash(k + 30) * 16));
      if (k % 3 === 0) x.lineTo(...p(0, 228));
    }
  });
}

/** 사방으로 갈라지는 섬광. 256x256 */
function paintFlare(x, [, mid, light]) {
  x.translate(128, 128);
  const g = x.createRadialGradient(0, 0, 0, 0, 0, 74);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.25, light);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g;
  x.globalAlpha = 0.85;
  x.fillRect(-80, -80, 160, 160);
  for (let k = 0; k < 18; k++) {
    const q = (k / 18) * TAU + hash(k) * 0.3;
    const l = 48 + hash(k + 40) ** 2 * 78;
    const w = 3 + hash(k + 70) * 4;
    x.fillStyle = k % 3 ? light : mid;
    x.globalAlpha = 0.9;
    x.beginPath();
    x.moveTo(Math.cos(q) * l, Math.sin(q) * l);
    x.lineTo(Math.cos(q + 1.57) * w, Math.sin(q + 1.57) * w);
    x.lineTo(Math.cos(q - 1.57) * w, Math.sin(q - 1.57) * w);
    x.fill();
  }
}

/** 위로 갈수록 옅어지는 빛기둥. 128x128 */
function paintBeam(x, [, mid, light]) {
  const g = x.createLinearGradient(0, 0, 128, 0);
  for (const [at, color, a] of [[0, mid, 0], [0.25, mid, 0.35], [0.42, light, 0.8], [0.5, '#ffffff', 1], [0.58, light, 0.8], [0.75, mid, 0.35], [1, mid, 0]]) {
    g.addColorStop(at, color + Math.round(a * 255).toString(16).padStart(2, '0'));
  }
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = 'destination-in';
  const fade = x.createLinearGradient(0, 0, 0, 128);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(0.55, '#000');
  x.fillStyle = fade;
  x.fillRect(0, 0, 128, 128);
}

/** 위를 향한 에테르 검. 96x384 */
function paintSword(x) {
  x.scale(2, 2);
  const halo = x.createRadialGradient(24, 84, 4, 24, 84, 96);
  halo.addColorStop(0, 'rgba(90,170,255,.5)');
  halo.addColorStop(1, 'rgba(60,130,255,0)');
  x.save();
  x.scale(1, 1);
  x.beginPath();
  x.ellipse(24, 86, 23, 90, 0, 0, TAU);
  x.fillStyle = halo;
  x.fill();
  x.restore();
  const blade = (side) => {
    x.beginPath();
    x.moveTo(24, 1);
    x.quadraticCurveTo(24 + side * 11, 20, 24 + side * 9.5, 40);
    x.lineTo(24 + side * 6, 60);
    x.lineTo(24 + side * 8, 128);
    x.lineTo(24 + side * 4, 142);
    x.lineTo(24, 142);
    x.closePath();
  };
  for (const [side, top, bottom] of [[-1, '#ffffff', '#8fd2ff'], [1, '#a9dcff', '#2f74e0']]) {
    const g = x.createLinearGradient(0, 0, 0, 142);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    x.fillStyle = g;
    blade(side);
    x.fill();
    x.strokeStyle = 'rgba(232,248,255,.9)';
    x.lineWidth = 1;
    x.stroke();
  }
  x.fillStyle = 'rgba(24,70,170,.55)'; // 피홈과 룬
  x.fillRect(23, 44, 2, 88);
  x.strokeStyle = '#ffffff';
  x.lineWidth = 1;
  x.beginPath();
  for (let k = 0; k < 5; k++) {
    x.moveTo(21, 58 + k * 14);
    x.lineTo(24, 54 + k * 14);
    x.lineTo(27, 58 + k * 14);
  }
  x.stroke();
  // 날개 모양 코등이와 자루
  x.fillStyle = '#e9f7ff';
  x.strokeStyle = '#4a86d8';
  for (const side of [-1, 1]) {
    x.beginPath();
    x.moveTo(24, 138);
    x.quadraticCurveTo(24 + side * 12, 142, 24 + side * 22, 128);
    x.quadraticCurveTo(24 + side * 20, 146, 24 + side * 10, 150);
    x.quadraticCurveTo(24 + side * 14, 154, 24 + side * 8, 158);
    x.lineTo(24, 152);
    x.closePath();
    x.fill();
    x.stroke();
  }
  x.fillStyle = '#4f7cc8';
  x.fillRect(21.5, 152, 5, 28);
  x.fillStyle = '#59c8ff';
  x.beginPath();
  x.arc(24, 146, 4, 0, TAU);
  x.arc(24, 184, 5, 0, TAU);
  x.fill();
  x.stroke();
}

/** 적의 큰 베기. 1024x1024 */
function paintGreat(x, [dark, mid, light]) {
  x.scale(2, 2);
  x.translate(256, 256);
  const lay = (color, alpha, ...args) => {
    x.fillStyle = color;
    x.globalAlpha = alpha;
    band(x, ...args, heavyHead);
  };
  lay(dark, 0.85, 250, -2.1, HEAD, 150);
  lay(mid, 0.4, 250, -1.7, HEAD, 104);
  for (let k = 0; k < 150; k++) {
    const u = hash(k + 3);
    const [start, end] = [-2.1 + hash(k + 90) * 2, HEAD - u * 0.4 - hash(k + 210) * 0.1];
    lay(k % 4 ? mid : light, 0.2 + 0.55 * hash(k + 370), 249 - u * u * 148, start, end, 1 + hash(k + 290) * 7 * (1 - u * 0.5));
  }
  lay(dark, 0.7, 236, -1.2, HEAD - 0.1, 9); // 두 겹으로 갈라진 날
  lay(light, 0.95, 250, -1.5, HEAD, 15);
  lay('#ffffff', 1, 250, -1, HEAD, 8);
}

/** 땅에서 솟는 굽은 뼈. 160x640, 끝이 위. seed마다 휘는 쪽과 금이 다르다. */
function paintFang(x, [dark, mid, light], seed) {
  const side = seed % 2 ? 1 : -1;
  const at = (u) => 80 + side * (Math.sin(u * 2.6) * 30 - 16) * (1 - u * 0.2);
  const half = (u) => 46 * (1 - u) ** 0.72 + 0.5;
  const edge = (from, to) => {
    x.beginPath();
    for (let i = 0; i <= 40; i++) x.lineTo(at(i / 40) + from * half(i / 40), 640 - (i / 40) * 636);
    for (let i = 40; i >= 0; i--) x.lineTo(at(i / 40) + to * half(i / 40), 640 - (i / 40) * 636);
    x.closePath();
  };
  // 옆으로 갈라져 나온 가시
  for (let k = 0; k < 3; k++) {
    const u = 0.14 + k * 0.21 + hash(seed * 7 + k) * 0.08;
    const d = (k + seed) % 2 ? 1 : -1;
    const [bx, by, l] = [at(u) + d * half(u) * 0.8, 640 - u * 636, 34 + hash(seed + k * 3) * 30];
    x.beginPath();
    x.moveTo(bx - d * 6, by + 20);
    x.quadraticCurveTo(bx + d * l * 0.8, by + 6, bx + d * l * 0.9, by - l * 1.5);
    x.quadraticCurveTo(bx + d * l * 0.3, by - 18, bx - d * 6, by - 22);
    x.fillStyle = d < 0 ? light : mid;
    x.fill();
    x.strokeStyle = dark;
    x.lineWidth = 2;
    x.stroke();
  }
  const g = x.createLinearGradient(34, 0, 126, 0);
  for (const [o, c] of [[0, light], [0.35, light], [0.6, mid], [1, dark]]) g.addColorStop(o, c);
  edge(-1, 1);
  x.fillStyle = g;
  x.fill();
  x.strokeStyle = dark;
  x.lineWidth = 2.6;
  x.stroke();
  edge(0.15, 1); // 그늘진 면
  x.fillStyle = dark;
  x.globalAlpha = 0.4;
  x.fill();
  edge(-0.72, -0.42);
  x.fillStyle = '#ffffff';
  x.globalAlpha = 0.45;
  x.fill();
  // 마디와 금
  x.strokeStyle = dark;
  x.globalAlpha = 0.6;
  for (let k = 0; k < 9; k++) {
    const u = 0.05 + k * 0.095;
    const [cx, w, y] = [at(u), half(u), 640 - u * 636];
    x.lineWidth = 3.4 * (1 - u * 0.6);
    x.beginPath();
    x.moveTo(cx - w, y - 6);
    x.quadraticCurveTo(cx, y + 12, cx + w, y - 8);
    x.moveTo(cx - w * 0.2, y - 2);
    x.lineTo(cx + w * (hash(k + seed) - 0.5), y - 24);
    x.lineTo(cx + w * (hash(k + seed + 5) - 0.3), y - 42);
    x.stroke();
  }
  x.globalAlpha = 1;
  // 뿌리는 어둠에 잠긴다
  x.globalCompositeOperation = 'source-atop';
  const root = x.createLinearGradient(0, 360, 0, 640);
  root.addColorStop(0, 'rgba(0,0,0,0)');
  root.addColorStop(1, dark);
  x.fillStyle = root;
  x.fillRect(0, 0, 160, 640);
}

/** 오른쪽으로 날아가는 원혼. 320x128 */
function paintSoul(x, [dark, mid, light]) {
  for (const [color, a, w, y0] of [[dark, 0.6, 46, 0], [mid, 0.55, 32, 4], [light, 0.5, 14, -4]]) {
    x.fillStyle = color;
    x.globalAlpha = a;
    x.beginPath();
    x.moveTo(4, 74 + y0);
    x.bezierCurveTo(80, 30 + y0, 150, 96 + y0, 246, 64 - w);
    x.arc(252, 64, w, -Math.PI / 2, Math.PI / 2);
    x.bezierCurveTo(170, 74 + w + y0, 110, 60 + y0, 4, 74 + y0);
    x.fill();
  }
  x.lineCap = 'round';
  for (let k = 0; k < 9; k++) {
    x.strokeStyle = k % 2 ? light : mid;
    x.globalAlpha = 0.7;
    x.lineWidth = 1 + hash(k) * 2.4;
    const y = 34 + k * 7.5;
    x.beginPath();
    x.moveTo(20 + hash(k + 3) * 110, y + (hash(k + 8) - 0.5) * 30);
    x.bezierCurveTo(130, y - 16, 170, y + 18, 236, mix(y, 64, 0.3));
    x.stroke();
  }
  // 울부짖는 얼굴
  x.globalAlpha = 0.8;
  x.fillStyle = light;
  x.beginPath();
  x.moveTo(228, 40);
  x.bezierCurveTo(250, 20, 296, 30, 297, 58);
  x.bezierCurveTo(298, 76, 288, 80, 286, 100);
  x.quadraticCurveTo(268, 112, 254, 98);
  x.bezierCurveTo(230, 88, 220, 60, 228, 40);
  x.fill();
  x.fillStyle = dark;
  x.globalAlpha = 1;
  x.beginPath();
  x.ellipse(257, 58, 12, 8, 0.5, 0, TAU); // 안쪽이 처진 빈 눈구멍
  x.ellipse(285, 58, 8.5, 6.5, -0.5, 0, TAU);
  x.fill();
  x.beginPath();
  x.ellipse(272, 89, 6.5, 17, 0.1, 0, TAU);
  x.fill();
}

/** 갈라진 땅. 512x96, 가운데 높이가 바닥 */
function paintFissure(x, [dark, mid, light]) {
  const zig = (y0, y1, w, seed) => {
    x.lineWidth = w;
    x.beginPath();
    for (let i = 0; i <= 26; i++) x.lineTo(6 + i * 19.2, mix(y0, y1, i / 26) + (hash(i + seed) - 0.5) * 20 * Math.sin((i / 26) * Math.PI));
    for (let i = 2; i < 25; i += 2) {
      const [px, py] = [6 + i * 19.2, mix(y0, y1, i / 26) + (hash(i + seed) - 0.5) * 20 * Math.sin((i / 26) * Math.PI)];
      const d = hash(i + seed + 40) > 0.5 ? 1 : -1;
      x.moveTo(px, py);
      x.lineTo(px + 14, py + d * 11);
      x.lineTo(px + 34, py + d * (12 + hash(i) * 12));
    }
    x.stroke();
  };
  x.lineJoin = x.lineCap = 'round';
  for (const [color, w, a] of [[dark, 15, 0.8], [mid, 7, 0.75], [light, 2.6, 1]]) {
    x.strokeStyle = color;
    x.globalAlpha = a;
    zig(48, 48, w, 5);
  }
}

/** 번개 한 줄기. 512x96 */
function paintBolt(x, [dark, mid, light]) {
  x.lineJoin = x.lineCap = 'round';
  for (const [color, w, a] of [[dark, 16, 0.5], [mid, 8, 0.7], [light, 4, 1], ['#ffffff', 2, 1]]) {
    x.strokeStyle = color;
    x.lineWidth = w;
    x.globalAlpha = a;
    x.beginPath();
    for (let i = 0; i <= 14; i++) x.lineTo(8 + i * 35.4, 48 + (hash(i + 71) - 0.5) * 66 * Math.sin((i / 14) * Math.PI));
    for (const i of [3, 6, 9, 11]) {
      const y = 48 + (hash(i + 71) - 0.5) * 66 * Math.sin((i / 14) * Math.PI);
      x.moveTo(8 + i * 35.4, y);
      x.lineTo(30 + i * 35.4, y + (hash(i) - 0.5) * 50);
      x.lineTo(62 + i * 35.4, mix(y, 48 + (hash(i + 5) - 0.5) * 84, 0.8));
    }
    x.stroke();
  }
}

/** 가로로 뻗는 광선. 512x128 */
function paintLaser(x, [dark, mid, light]) {
  for (const [w, color, a] of [[62, dark, 0.35], [52, dark, 0.5], [42, mid, 0.5], [32, mid, 0.7], [21, light, 0.8], [12, '#ffffff', 1]]) {
    x.fillStyle = color;
    x.globalAlpha = a;
    x.beginPath();
    for (let i = 0; i <= 64; i++) x.lineTo(i * 8, 64 - w - Math.sin((i / 64) * TAU * 3 + w) * w * 0.07);
    for (let i = 64; i >= 0; i--) x.lineTo(i * 8, 64 + w + Math.sin((i / 64) * TAU * 2 + w * 2) * w * 0.07);
    x.fill();
  }
}

/** 빛나는 선: 어두운 테, 중심 색, 밝은 심을 겹쳐 긋는다. */
function glowLine(x, [dark, mid, light], w, path) {
  x.lineJoin = x.lineCap = 'round';
  for (const [color, k, a] of [[dark, 3, 0.45], [mid, 1.7, 0.7], [light, 0.7, 1]]) {
    x.strokeStyle = color;
    x.lineWidth = w * k;
    x.globalAlpha = a;
    x.beginPath();
    path();
    x.stroke();
  }
  x.globalAlpha = 1;
}

const polygon = (x, points) => {
  for (const [i, q] of points.entries()) x[i ? 'lineTo' : 'moveTo'](...q);
  x.closePath();
};

/** 버프마다 다른 문장. 256x256 */
const EMBLEMS = {
  // 불꽃 같은 기운이 감도는 검
  aura_weapon(x, p) {
    x.fillStyle = p[2];
    x.beginPath();
    polygon(x, [[0, -112], [13, -86], [9, 40], [34, 46], [34, 58], [8, 60], [6, 98], [0, 106], [-6, 98], [-8, 60], [-34, 58], [-34, 46], [-9, 40], [-13, -86]]);
    x.fill();
    for (const side of [-1, 1]) {
      for (const [d, top, low] of [[30, -96, 34], [54, -52, 40], [76, -10, 30]]) {
        glowLine(x, p, 5, () => {
          x.moveTo(side * (d - 12), low);
          x.bezierCurveTo(side * (d + 22), low - 26, side * (d - 14), mix(low, top, 0.6), side * (d + 4), top);
        });
      }
    }
  },
  // 여섯 모서리로 뻗는 회로
  overdrive(x, p) {
    const at = (q, d) => [Math.cos(q) * d, Math.sin(q) * d];
    glowLine(x, p, 6, () => polygon(x, [0, 1, 2, 3, 4, 5].map((k) => at((k / 6) * TAU + 0.52, 62))));
    glowLine(x, p, 5, () => {
      for (let k = 0; k < 6; k++) {
        const q = (k / 6) * TAU + 0.52;
        x.moveTo(...at(q, 62));
        x.lineTo(...at(q, 82));
        x.lineTo(...at(q + 0.24, 102));
        x.moveTo(...at(q + 0.52, 54));
        x.lineTo(...at(q + 0.52, 78));
      }
    });
    x.fillStyle = p[2];
    x.beginPath();
    polygon(x, [[0, -34], [22, 0], [0, 34], [-22, 0]]);
    for (let k = 0; k < 6; k++) {
      for (const [turn, d] of [[0.76, 104], [1.04, 82]]) {
        const [cx, cy] = at((k / 6) * TAU + turn, d);
        x.moveTo(cx + 8, cy);
        x.arc(cx, cy, 8, 0, TAU);
      }
    }
    x.fill();
  },
  // 빛의 고리와 날개
  blessing(x, p) {
    glowLine(x, p, 6, () => x.ellipse(0, -78, 44, 14, 0, 0, TAU));
    for (const side of [-1, 1]) {
      x.save();
      x.translate(side * 8, 34);
      x.scale(side * 0.66, 0.66);
      x.rotate(0.5);
      paintWing(x, p);
      x.restore();
    }
    x.fillStyle = '#ffffff';
    x.beginPath();
    x.moveTo(0, -46);
    x.quadraticCurveTo(5, 10, 14, 24);
    x.quadraticCurveTo(12, 52, 0, 84);
    x.quadraticCurveTo(-12, 52, -14, 24);
    x.quadraticCurveTo(-5, 10, 0, -46);
    x.fill();
  },
  // 햇살을 두른 왕관
  race_of_god(x, p) {
    for (let k = 0; k < 16; k++) {
      const q = (k / 16) * TAU;
      const [a, b, w] = k % 2 ? [76, 94, 0.05] : [74, 118, 0.09];
      x.fillStyle = k % 2 ? p[1] : p[2];
      x.beginPath();
      polygon(x, [[Math.cos(q) * b, Math.sin(q) * b], [Math.cos(q + w) * a, Math.sin(q + w) * a], [Math.cos(q - w) * a, Math.sin(q - w) * a]]);
      x.fill();
    }
    glowLine(x, p, 4, () => x.arc(0, 0, 66, 0, TAU));
    x.fillStyle = p[2];
    x.beginPath();
    polygon(x, [[-44, 30], [-50, -24], [-24, 0], [0, -44], [24, 0], [50, -24], [44, 30]]);
    x.rect(-44, 37, 88, 10);
    x.fill();
  },
  // 깎은 수정 방패
  nobility(x, p) {
    x.scale(0.94, 0.94);
    facets(x, p, 78, 112);
  },
  // 못을 박은 강철 방패
  body_of_steel(x, p) {
    const plate = () => {
      x.moveTo(-74, -84);
      x.quadraticCurveTo(0, -108, 74, -84);
      x.quadraticCurveTo(82, 40, 0, 110);
      x.quadraticCurveTo(-82, 40, -74, -84);
    };
    x.fillStyle = p[1];
    x.globalAlpha = 0.45;
    x.beginPath();
    plate();
    x.fill();
    glowLine(x, p, 9, plate);
    glowLine(x, p, 7, () => {
      x.moveTo(0, -92);
      x.lineTo(0, 100);
      x.moveTo(-76, -22);
      x.lineTo(76, -22);
    });
    x.fillStyle = '#ffffff';
    x.beginPath();
    for (const [cx, cy] of [[-46, -58], [46, -58], [-42, 14], [42, 14]]) {
      x.moveTo(cx + 9, cy);
      x.arc(cx, cy, 9, 0, TAU);
    }
    x.fill();
  },
  // 둥글게 도는 네 자루의 검
  restore(x, p) {
    glowLine(x, p, 5, () => x.arc(0, 0, 58, 0, TAU));
    for (let k = 0; k < 4; k++) {
      x.save();
      x.rotate((k / 4) * TAU + 0.4);
      x.fillStyle = p[2];
      x.beginPath();
      polygon(x, [[-30, -86], [40, -92], [58, -84], [40, -76], [-30, -80]]);
      polygon(x, [[-30, -98], [-22, -98], [-22, -68], [-30, -68]]);
      polygon(x, [[-54, -87], [-30, -87], [-30, -79], [-54, -79]]);
      x.fill();
      x.restore();
    }
    x.fillStyle = '#ffffff';
    x.beginPath();
    polygon(x, [[0, -30], [16, 0], [0, 30], [-16, 0]]);
    x.fill();
  },
};
/** 버프의 색 */
const BUFF_COLOR = {
  aura_weapon: 'ether', overdrive: 'ether', blessing: 'gold', race_of_god: 'gold', nobility: 'ether', body_of_steel: 'steel', restore: 'ether',
};
export const hasEmblem = (id) => id in EMBLEMS;

/** 오른쪽으로 펼친 날개. 뿌리가 (0, 0) */
function paintWing(x, [, mid, light]) {
  for (let k = 0; k < 6; k++) {
    const q = -1.32 + k * 0.3;
    const l = 150 - k * 17;
    const [ex, ey] = [Math.cos(q) * l, Math.sin(q) * l];
    const [nx, ny] = [-Math.sin(q) * 15, Math.cos(q) * 15];
    x.beginPath();
    x.moveTo(0, k * 5);
    x.quadraticCurveTo(ex * 0.55 - nx, ey * 0.55 - ny, ex, ey);
    x.quadraticCurveTo(ex * 0.6 + nx * 1.3, ey * 0.6 + ny * 1.3, 0, k * 5 + 8);
    x.globalAlpha = 0.8;
    x.fillStyle = k % 2 ? mid : light;
    x.fill();
    x.globalAlpha = 1;
    x.strokeStyle = '#ffffff';
    x.lineWidth = 2;
    x.stroke();
  }
}

/** 길쭉한 수정의 깎인 면 */
function facets(x, [, mid, light], w, h) {
  const out = [[0, -h], [w * 0.72, -h * 0.62], [w, 0], [w * 0.72, h * 0.62], [0, h], [-w * 0.72, h * 0.62], [-w, 0], [-w * 0.72, -h * 0.62]];
  const inner = out.map(([a, b]) => [a * 0.66, b * 0.7]);
  for (let k = 0; k < 8; k++) {
    const n = (k + 1) % 8;
    x.beginPath();
    polygon(x, [out[k], out[n], inner[n], inner[k]]);
    x.fillStyle = [light, mid, mid, light][k % 4];
    x.globalAlpha = 0.16 + 0.3 * hash(k + 2);
    x.fill();
  }
  x.globalAlpha = 1;
  x.strokeStyle = light;
  x.lineJoin = 'round';
  x.lineWidth = 2;
  x.beginPath();
  polygon(x, inner);
  for (let k = 0; k < 8; k++) {
    x.moveTo(...out[k]);
    x.lineTo(...inner[k]);
  }
  x.globalAlpha = 0.65;
  x.stroke();
  x.globalAlpha = 1;
  x.lineWidth = 5;
  x.beginPath();
  polygon(x, out);
  x.stroke();
}

/** 깃털 한 장. 160x48, 깃대가 왼쪽 */
function paintFeather(x, [, mid, light]) {
  const vane = (side, color) => {
    x.beginPath();
    x.moveTo(26, 24);
    x.bezierCurveTo(50, 24 + side * 24, 116, 24 + side * 21, 156, 24 - side * 2);
    x.lineTo(26, 24);
    x.fillStyle = color;
    x.fill();
  };
  x.globalAlpha = 0.95;
  vane(-1, light);
  vane(1, mid);
  x.globalCompositeOperation = 'destination-out'; // 갈라진 깃
  x.lineWidth = 2.4;
  x.beginPath();
  for (const [a, side] of [[62, -1], [96, -1], [78, 1], [118, 1]]) {
    x.moveTo(a, 24 + side * 3);
    x.lineTo(a + 16, 24 + side * 24);
  }
  x.stroke();
  x.globalCompositeOperation = 'source-over';
  x.strokeStyle = '#ffffff';
  x.lineWidth = 2.4;
  x.beginPath();
  x.moveTo(3, 25);
  x.quadraticCurveTo(80, 21, 154, 24);
  x.stroke();
}

/** 깎은 보석. 64x128 */
function paintGem(x, [dark, mid, light]) {
  for (const [points, color] of [
    [[[32, 2], [6, 46], [32, 56]], '#ffffff'], [[[32, 2], [58, 46], [32, 56]], light],
    [[[6, 46], [32, 56], [32, 126]], light], [[[58, 46], [32, 56], [32, 126]], mid],
  ]) {
    x.beginPath();
    polygon(x, points);
    x.fillStyle = color;
    x.fill();
  }
  x.strokeStyle = dark;
  x.globalAlpha = 0.6;
  x.lineWidth = 2;
  x.beginPath();
  polygon(x, [[32, 2], [58, 46], [32, 126], [6, 46]]);
  x.stroke();
}

/** 끊어진 사슬 고리. 64x40 */
function paintLink(x, p) {
  x.translate(32, 20);
  glowLine(x, p, 4.5, () => x.ellipse(0, 0, 22, 11, 0, 0.55, TAU - 0.35));
}

/** 발밑의 회로. 512x512 */
function paintCircuit(x, p) {
  x.translate(256, 256);
  const at = (q, d) => [Math.cos(q) * d, Math.sin(q) * d];
  glowLine(x, p, 5, () => {
    for (let k = 0; k < 12; k++) {
      const q = (k / 12) * TAU;
      const far = k % 2 ? 176 : 214;
      x.moveTo(...at(q, 96));
      x.lineTo(...at(q, far - 42));
      x.lineTo(...at(q + 0.2, far));
      if (k % 2) x.lineTo(...at(q + 0.42, far));
    }
  });
  glowLine(x, p, 6, () => polygon(x, [0, 1, 2, 3, 4, 5].map((k) => at((k / 6) * TAU, 96))));
  x.fillStyle = p[2];
  x.beginPath();
  for (let k = 0; k < 12; k++) {
    const [cx, cy] = at((k / 12) * TAU + (k % 2 ? 0.42 : 0.2), k % 2 ? 176 : 214);
    x.moveTo(cx + 10, cy);
    x.arc(cx, cy, 10, 0, TAU);
  }
  x.fill();
}

const SPRITES = {
  ...Object.fromEntries(Object.entries(EMBLEMS).map(([id, paint]) => [id, [256, 256, (x, p) => {
    x.translate(128, 128);
    paint(x, p);
  }]])),
  wing: [160, 256, (x, p) => {
    x.translate(6, 170);
    paintWing(x, p);
  }],
  crystal: [200, 260, (x, p) => {
    x.translate(100, 130);
    facets(x, p, 92, 122);
  }],
  feather: [160, 48, paintFeather],
  gem: [64, 128, paintGem],
  link: [64, 40, paintLink],
  circuit: [512, 512, paintCircuit],
  great: [1024, 1024, paintGreat],
  fang0: [160, 640, (x, p) => paintFang(x, p, 0)],
  fang1: [160, 640, (x, p) => paintFang(x, p, 1)],
  fang2: [160, 640, (x, p) => paintFang(x, p, 4)],
  soul: [320, 128, paintSoul],
  fissure: [512, 96, paintFissure],
  bolt: [512, 96, paintBolt],
  laser: [512, 128, paintLaser],
  slash: [512, 512, (x, p) => paintSlash(x, p, heavyHead, -2.2, HEAD)],
  swipe: [512, 512, (x, p) => paintSlash(x, p, heavyHead, -1.6, HEAD)],
  wave: [512, 512, (x, p) => paintSlash(x, p, even, -1.2, 1.2)],
  cut: [512, 64, paintCut],
  spike: [96, 256, paintSpike],
  sigil: [512, 512, paintSigil],
  flare: [256, 256, paintFlare],
  beam: [128, 128, paintBeam],
  sword: [96, 384, paintSword],
};
const baked = new Map();

/** 이름과 색으로 그림을 꺼낸다. 처음 쓸 때 한 번만 그린다. */
export function sprite(name, color = 'ether') {
  const key = `${name}-${color}`;
  let c = baked.get(key);
  if (!c) {
    const [w, h, paint] = SPRITES[name];
    c = makeCanvas(w, h);
    paint(c.getContext('2d'), PALETTES[color]);
    baked.set(key, c);
  }
  return c;
}

/** 전투 중에 멈칫하지 않도록 이 직업이 쓸 그림을 미리 그린다. */
export function prepareSkills({ long }) {
  sprite('flare', 'gold');
  for (const name of ['sigil', 'beam']) sprite(name, 'gold');
  if (!long) {
    for (const name of ['flare', 'swipe']) sprite(name, 'steel');
    return sprite('sword');
  }
  sprite('swipe', 'ether');
  for (const name of ['wave', 'slash', 'cut', 'spike', 'sigil', 'flare', 'beam']) sprite(name);
  sprite('cut', 'rose');
  for (const [id, color] of Object.entries(BUFF_COLOR)) sprite(id, color);
  for (const name of ['wing', 'crystal', 'feather', 'gem', 'link', 'circuit']) sprite(name);
  for (const name of ['cut', 'flare', 'gem']) sprite(name, 'steel');
  return sprite('sword');
}

// ── 찍는 도구 ──

/** 그림의 가운데를 (x, y)에 놓고 폭 w, 높이 h로 돌려 찍는다. */
export function stamp({ ctx }, img, x, y, w, h, angle, alpha) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  if (angle) ctx.rotate(angle);
  ctx.globalAlpha = clamp(alpha);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
}

/** 납작하게 눕혀 바닥에 깐 마법진 */
export function floorSigil({ ctx }, color, x, y, radius, turn, alpha, flat = 0.16) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, flat);
  ctx.rotate(turn);
  ctx.globalAlpha = clamp(alpha);
  ctx.drawImage(sprite('sigil', color), -radius, -radius, radius * 2, radius * 2);
  ctx.restore();
}

/** 앞을 휩쓰는 베기. g는 휘두른 정도(0~1), flip -1이면 아래에서 위로. */
function sweep({ ctx }, color, reach, g, alpha, { x = 0, y = -30, tilt = 0, flat = 0.36, flip = 1 } = {}) {
  if (alpha <= 0 || g <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  const s = (reach / 250) * mix(0.9, 1.02, g);
  ctx.scale(s, s * flat * flip);
  // 몸 뒤로 넘어가는 꼬리는 자른다
  ctx.beginPath();
  ctx.moveTo(-8, 0);
  ctx.arc(-8, 0, 270, -1.62, 1.62);
  ctx.clip();
  ctx.rotate(mix(-1.7, 0.06, g));
  ctx.globalAlpha = clamp(alpha);
  ctx.drawImage(sprite('swipe', color), -256, -256);
  ctx.restore();
}

/** 한 점에서 튀어 나가는 빛 조각 */
export function shards(r, n, x, y, from, to, far, g, alpha, color, seed = 0) {
  for (let k = 0; k < n; k++) {
    const q = mix(from, to, (k + hash(k + seed)) / n);
    const d = far * (0.35 + 0.65 * hash(k + seed + 9)) * g;
    const l = (12 + 26 * hash(k + seed + 17)) * (1 - g * 0.6);
    const [c, s] = [Math.cos(q), Math.sin(q)];
    r.streak(x + c * d, y + s * d, x + c * (d + l), y + s * (d + l), 2.8, alpha, color);
  }
}

/** 바닥에서 차례로 솟는 수정 */
function spikes(r, xs, floor, height, t, alpha) {
  for (const [k, x] of xs.entries()) {
    const up = easeOut(clamp((t - k * 0.35) / 4));
    if (up <= 0) continue;
    const h = height * (0.6 + 0.4 * hash(k + 3)) * up;
    const { ctx } = r;
    ctx.globalAlpha = clamp(alpha);
    ctx.drawImage(sprite('spike'), 0, 0, 96, 256, x - h * 0.19, floor - h, h * 0.38, h);
  }
  r.ctx.globalAlpha = 1;
}

// ── 시전 동작에 붙는 효과 ──

/** 시전 중인 스킬. t는 판정 시작 기준 프레임 (음수면 선딜). */
export function drawAct(r, p) {
  const def = p.act && r.cls.skills[p.act.skill];
  if (!def) return;
  const { phase, left } = p.act;
  const t = phase === 'startup' ? -left : phase === 'active' ? def.active - left : def.active + def.recovery - left;
  drawSkill(r, def.id, def.hitbox, t, def.active, p.x, p.y, p.facing);
}

/** 저절로 나가는 스킬이 화면에 남는 프레임과, 그중 또렷한 프레임. 디바이드보다 오래 남아야 구분된다. */
export const autoLife = (id) => (/creation|shard/.test(id) ? [30, 19] : [16, 5]);

/** n은 크리에이션으로 나가는 검의 수 */
export function drawSkill(r, id, box, t, active, x, y, dir, n = 6) {
  const { ctx, look } = r;
  const main = look.long ? 'ether' : 'steel';
  const light = PALETTES[main][2];
  const a = clamp(1 - (t - active) / 10); // 판정이 끝나면 10프레임에 걸쳐 사라진다
  ctx.save();
  ctx.translate(x, sy(y + 36));
  ctx.scale(dir < 0 ? -1 : 1, 1);
  ctx.globalCompositeOperation = 'lighter';
  if (t < 0) {
    // 선딜: 검으로 빛이 모인다
    const p = 1 - clamp(-t / 12);
    r.drawGlow(main, 14, -14, 26 + p * 18, 0.45);
    for (let k = 0; k < 6; k++) {
      const q = hash(k + 2) * TAU;
      const d = 14 + (1 - p) * (24 + hash(k) * 30);
      r.streak(14 + Math.cos(q) * d, -14 + Math.sin(q) * d, 14 + Math.cos(q) * (d + 14), -14 + Math.sin(q) * (d + 14), 1.8, 0.7 * p, light);
    }
  } else if (a > 0) {
    const g = easeOut(clamp((t + 1) / 6));
    const late = easeOut(clamp((t - 2) / 7));
    const front = box?.front ?? 0;
    const ground = 36 + y; // 이 좌표에서 바닥의 높이
    switch (id) {
      case 'attack':
        sweep(r, main, front * 0.96, late, a * 0.25, { flat: 0.42, tilt: -0.1 });
        sweep(r, main, front, g, a * 0.95, { flat: 0.38, tilt: -0.1 });
        stamp(r, sprite('flare', main), front * 0.8, -20 + g * 22, 92, 92, t * 0.05, a * (1 - late) * 0.8);
        shards(r, 9, front * 0.62, -18, -0.7, 0.9, front * 0.45, g, a, light, 3);
        break;
      case 'follow': // 대전의 2타: 반대로 올려 베며 앞으로 길게 뻗는다
        sweep(r, main, front * 0.9, late, a * 0.3, { flat: 0.3, tilt: 0.12, flip: -1 });
        sweep(r, main, front, g, a, { flat: 0.3, tilt: 0.12, y: -24, flip: -1 });
        stamp(r, sprite('cut', main), front * 0.55, -24, front * (0.7 + g * 0.6), 30, 0, a * 0.9);
        stamp(r, sprite('flare', main), front * 0.86, -24, 130, 130, t * 0.05, a * (1 - late));
        shards(r, 14, front * 0.7, -24, -0.5, 0.5, front * 0.5, g, a, light, 5);
        break;
      case 'divide': {
        // 엇갈린 두 번의 베기와, 겹친 자리의 섬광
        const second = easeOut(clamp((t - 1) / 6));
        sweep(r, main, front * 0.95, late, a * 0.35, { flat: 0.5, tilt: 0.16 });
        sweep(r, main, front, g, a * 0.75, { flat: 0.4, tilt: 0.2, y: -52 });
        sweep(r, main, front * 0.97, second, a * 0.7, { flat: 0.4, tilt: -0.2, y: -8, flip: -1 });
        stamp(r, sprite('cut'), front * 0.56, -30, front * (0.6 + g * 0.55), 34, 0, a * 0.9);
        stamp(r, sprite('flare'), front * 0.62, -30, 190 * (0.6 + g * 0.5), 190 * (0.6 + g * 0.5), 0.2, a * a * 0.75);
        shards(r, 16, front * 0.6, -30, -1.2, 1.2, front * 0.5, g, a, light, 11);
        break;
      }
      case 'creation':
        // 등 뒤에 은빛 검이 늘어섰다가 한 자루씩 날아가 꿰뚫는다
        for (let k = 0; k < n; k++) {
          const show = clamp((t + 1) / 3);
          const go = clamp((t - 2 - k * 1.1) / 7) ** 1.5;
          const [sx, sy0] = [-34 - (k % 3) * 26, -74 - k * 17];
          const [ex, ey] = [front * 0.98, -46 + (k - n / 2) * 13];
          const q = Math.atan2(ey - sy0, ex - sx);
          const [cx, cy] = [mix(sx, ex, go), mix(sy0, ey, go)];
          const fade = a * show * clamp((1 - go) * 5);
          if (go > 0) stamp(r, sprite('cut', 'steel'), cx - Math.cos(q) * 70, cy - Math.sin(q) * 70, 150, 14, q, fade * 0.7);
          r.drawSword(cx, cy, q + Math.PI / 2, 72, fade * 0.9);
        }
        break;
      case 'shard':
        // 보석 조각이 부채꼴로 흩어져 박히고, 하나씩 깨진다
        for (let k = 0; k < 5; k++) {
          const go = easeOut(clamp((t - 1 - k * 0.7) / 9));
          const q = -0.62 + k * 0.27;
          const d = front * (0.34 + 0.1 * (k % 2)) * go + 30;
          const [cx, cy] = [Math.cos(q) * d * 1.5, -36 + Math.sin(q) * d];
          const pop = clamp((t - 11 - k) / 8);
          if (pop <= 0) stamp(r, sprite('gem', 'steel'), cx, cy, 25, 54, q + Math.PI / 2, a * clamp(go * 4));
          else {
            stamp(r, sprite('flare', 'steel'), cx, cy, 90 * easeOut(pop), 90 * easeOut(pop), k, (1 - pop) * 0.9);
            for (let c = 0; c < 4; c++) {
              const turn = q + (c / 4) * TAU + 0.6;
              const far = 12 + 40 * easeOut(pop);
              stamp(r, sprite('gem', 'steel'), cx + Math.cos(turn) * far, cy + Math.sin(turn) * far, 9, 20, turn + 1.57, 1 - pop);
            }
          }
        }
        break;
      case 'tread': {
        // 내려찍은 자리에서 양쪽으로 수정이 솟는다
        for (const [dx, w] of [[-16, 26], [0, 60], [16, 26]]) {
          ctx.globalAlpha = a * 0.8;
          ctx.drawImage(sprite('beam'), dx - w / 2, -230, w, 230 + 36);
        }
        stamp(r, sprite('flare'), 0, 28, 260 * g, 130 * g, 0, a);
        floorSigil(r, 'ether', 0, 34, front * g, t * 0.05, a * 0.8, 0.13);
        const xs = [30, -30, 78, -78, 128, -128, 180, -180].map((d) => d * (front / 230));
        if (y < 60) spikes(r, xs, ground, 118, t, a * 0.85);
        shards(r, 14, 0, 26, -Math.PI, 0, 190, g, a, light, 31);
        break;
      }
      case 'gathering':
        // 사방의 검기가 나선으로 빨려 든다
        for (let k = 0; k < 3; k++) {
          const s = front * mix(1.05, 0.25, clamp(g - k * 0.12)) * (1 - k * 0.12);
          ctx.save();
          ctx.translate(0, -70);
          ctx.scale(1, 0.34);
          ctx.rotate(k * 2.1 + t * 0.32);
          ctx.globalAlpha = a * (0.75 - k * 0.15);
          ctx.drawImage(sprite('slash'), -s, -s, s * 2, s * 2);
          ctx.restore();
        }
        for (let k = 0; k < 14; k++) {
          const q = hash(k) * TAU;
          const d = front * (1 - g * 0.8) * (0.5 + hash(k + 5) * 0.5);
          r.streak(Math.cos(q) * d, -70 + Math.sin(q) * d * 0.42, Math.cos(q) * (d + 70), -70 + Math.sin(q) * (d + 70) * 0.42, 4, a, light);
        }
        stamp(r, sprite('flare'), 0, -70, 200 * g, 200 * g, t * 0.1, a * 0.7);
        break;
      case 'grave': {
        // 거대한 검이 꽂히고 수정이 갈라져 나온다
        const cx = front * 0.5;
        const fall = easeOut(clamp((t + 1) / 4));
        ctx.globalAlpha = a * 0.7;
        ctx.drawImage(sprite('beam'), cx - 60, -420, 120, 420 + 36);
        r.drawSword(cx, mix(-380, -78, fall), Math.PI, 300, a);
        if (fall >= 1) {
          floorSigil(r, 'ether', cx, 34, 210 * late, t * 0.04, a);
          stamp(r, sprite('flare'), cx, 24, 300 * late, 150 * late, 0, a);
          spikes(r, [cx - 44, cx + 48, cx - 96, cx + 102, cx - 146, cx + 152], ground, 130, t - 3, a * 0.9);
        }
        shards(r, 16, cx, 20, -Math.PI, 0, 230, late, a, light, 41);
        break;
      }
      case 'squall':
        // 위로 갈수록 넓어지는 칼바람
        for (let k = 0; k < 6; k++) {
          const s = (110 + k * 62) * (0.5 + g * 0.55);
          ctx.save();
          ctx.translate(Math.sin(t * 0.5 + k) * 8, 20 - k * 52);
          ctx.scale(1, 0.24);
          ctx.rotate(t * 0.55 + k * 1.3);
          ctx.globalAlpha = a * 0.75;
          ctx.drawImage(sprite('slash'), -s, -s, s * 2, s * 2);
          ctx.restore();
        }
        floorSigil(r, 'ether', 0, 34, 260 * g, -t * 0.1, a * 0.9);
        shards(r, 18, 0, -40, -Math.PI, 0, 330, g, a, light, 53);
        break;
      case 'hecate':
      case 'styx': {
        const n = id === 'styx' ? 11 : 5;
        for (let k = 0; k < n; k++) {
          const q = (k / (n - 1) - 0.5) * (id === 'styx' ? 1.5 : 1.0);
          const go = easeOut(clamp((t + 1 - (k % 4)) / 6));
          const d = front * (0.35 + go * 0.55);
          stamp(r, sprite('cut', 'rose'), Math.cos(q) * d * 0.55, -60 + Math.sin(q) * d * 0.55, d, 24, q, a * go);
        }
        stamp(r, sprite('flare'), 0, -60, 170 * g, 170 * g, t * 0.08, a * 0.7);
        break;
      }
      case 'erda_nova':
        floorSigil(r, 'gold', 0, 30, front * g, t * 0.08, a, 0.2);
        floorSigil(r, 'gold', 0, 30, front * 0.6 * late, -t * 0.12, a * 0.8, 0.2);
        for (const [k, dx] of [-0.8, -0.45, 0, 0.45, 0.8].entries()) {
          const w = (k === 2 ? 90 : 46) * (1 - late * 0.5);
          ctx.globalAlpha = a * 0.7;
          ctx.drawImage(sprite('beam', 'gold'), dx * front * g - w / 2, -430, w, 466);
        }
        stamp(r, sprite('flare', 'gold'), 0, -20, 340 * g, 340 * g, t * 0.04, a);
        break;
      case 'aura_wave': {
        const go = clamp((t + 1) / (active + 8));
        for (let k = 0; k < 3; k++) stamp(r, sprite('wave'), front * clamp(go - k * 0.07) - 60, -10, 190, 150, 0, a * (0.9 - k * 0.3));
        break;
      }
      case 'spell_storm':
        for (let k = 0; k < 8; k++) {
          const go = clamp((t + 1 - k * 0.8) / 5);
          if (go <= 0) continue;
          const q = hash(k + 7) * Math.PI;
          stamp(r, sprite('cut'), (hash(k + 1) - 0.5) * 760, -90 + (hash(k + 4) - 0.5) * 300, 330 * easeOut(go), 30, q, a * (1.2 - go));
        }
        break;
      case 'maestro':
      case 'einheit':
      case 'ruefe':
      case 'dike':
      case 'feather':
        break; // 필드나 플레이어 쪽에서 그린다
      case 'blink':
        stamp(r, sprite('flare'), 0, 0, 130 * g, 130 * g, 0.4, (1 - late) * 0.8);
        break;
      default:
        if (box) {
          sweep(r, main, front * 0.95, g, a * 0.85, { flat: 0.4 });
          shards(r, 8, front * 0.6, -28, -0.8, 0.9, front * 0.4, g, a, light, 61);
        } else {
          // 버프: 발밑의 마법진과 솟는 빛
          const color = look.long ? BUFF_COLOR[id] ?? 'ether' : 'gold';
          floorSigil(r, color === 'steel' ? 'gold' : color, 0, 34, 104 * g, t * 0.06, a);
          ctx.globalAlpha = a * (hasEmblem(id) ? 0.25 : 0.5); // 문장이 있으면 그 뒤를 어둡게 둔다
          ctx.drawImage(sprite('beam', color === 'steel' ? 'gold' : color), -46, -190, 92, 226);
          for (let k = 0; k < 9; k++) {
            const px = (hash(k) - 0.5) * 120;
            const py = 30 - ((hash(k + 3) * 60 + t * (6 + hash(k + 6) * 6)) % 170);
            r.streak(px, py + 13, px, py - 13, 2.4, a, PALETTES[color][2]);
          }
        }
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// ── 소환된 검과 필드 ──

export function drawSwords(r, snap) {
  const b = snap.boss.actor;
  const list = snap.swords ?? [];
  const { ctx, f } = r;
  ctx.globalCompositeOperation = 'lighter';
  for (const [i, s] of list.entries()) {
    if (!s) {
      r.swordTrail[i] = null;
      continue;
    }
    // 칼끝은 마지막으로 움직인 방향을 본다
    const old = r.swordTrail[i];
    const [vx, vy] = old ? [s.x - old.x, s.y - old.y] : [0, 0];
    const moving = Math.hypot(vx, vy) > 1;
    const aim = moving ? Math.atan2(-vy, vx) + Math.PI / 2 : old?.aim ?? Math.PI;
    r.swordTrail[i] = { x: s.x, y: s.y, aim };
    // 멈춘 검은 같은 점에 겹치므로 조금 벌려 세운다
    const spread = s.hold > 0 && !s.gather ? (i - 2.5) * 16 : 0;
    const x = s.x + spread;
    const y = sy(s.y + 14) - (s.hold > 0 ? 0 : (i % 3) * 8);
    if (s.passing && s.interval - s.timer < 8) r.drawGlow('ether', x, y, 40, 0.6);
    if (moving) {
      const l = Math.min(150, Math.hypot(vx, vy) * 6);
      const [bx, by] = [Math.sin(aim), -Math.cos(aim)];
      stamp(r, sprite('cut'), x - bx * l * 0.5, y - by * l * 0.5, l + 40, 20, aim - Math.PI / 2, 0.55);
    } else {
      r.drawGlow('ether', x, y, 30, 0.25);
    }
    r.drawSword(x, y, aim, 70, 0.9);
  }
  drawBloom(r, snap.bloom);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

/** 블로섬: 검이 있던 자리마다 꽃이 부풀다가 터진다. 터진 뒤에는 잠깐 잔상이 남는다. */
function drawBloom(r, bloom) {
  if (bloom) r.lastBloom = { ...bloom, end: r.f + bloom.left };
  const b = r.lastBloom;
  if (!b) return;
  const after = r.f - b.end;
  if (after > 14 || after < -200) {
    r.lastBloom = null;
    return;
  }
  const { ctx } = r;
  const grow = bloom ? 0.25 + 0.2 * clamp(1 + after / 72) : mix(0.45, 1, easeOut(clamp(after / 6)));
  const alpha = bloom ? 0.35 + 0.35 * clamp(1 + after / 72) : 1 - clamp(after / 14);
  for (const [k, spot] of b.spots.entries()) {
    if (!spot) continue;
    const [x, y] = [spot[0] + (k - 2.5) * 6, sy(spot[1])];
    const size = b.range * grow * 0.8;
    r.drawGlow('ether', x, y, size, alpha * 0.45);
    for (const [n, far, len, turn] of [[8, 0.5, 0.72, 0.01], [6, 0.26, 0.46, -0.016]]) {
      for (let q = 0; q < n; q++) {
        const a = (q / n) * TAU + k * 0.35 + r.f * turn;
        r.drawSword(x + Math.cos(a) * size * far, y + Math.sin(a) * size * far, a + Math.PI / 2, size * len, alpha * 0.55);
      }
    }
    if (!bloom) {
      const burst = easeOut(clamp(after / 9));
      stamp(r, sprite('flare'), x, y, size * 1.5, size * 1.5, k * 0.7, alpha * 0.8);
      shards(r, 10, x, y, 0, TAU, size * 0.95, burst, alpha, '#d8f2ff', k * 13);
    }
  }
  ctx.globalAlpha = 1;
}

/** 이 지속 타격이 처음에 가진 횟수. 한 번이라도 때렸는지 알 때 쓴다. */
const fullCount = (r, id, fd) => r.cls.skills.find((s) => s.id === id).effects.find((e) => e.type === 'field' && e.interval === fd.interval)?.count ?? 0;

export function drawFields(r, snap) {
  const { ctx, f } = r;
  const px = snap.player.x;
  const bx = snap.boss.actor.x;
  ctx.globalCompositeOperation = 'lighter';
  for (const [i, fd] of (snap.fields ?? []).entries()) {
    if (!fd) continue;
    const x = fd.anchor === 'player' ? px : fd.anchor === 'boss' ? bx : fd.x;
    const firing = fd.timer <= Math.max(fd.interval, 1);
    const pulse = firing ? 1 - fd.timer / Math.max(fd.interval, 1) : 0;
    const ready = clamp(1 - fd.timer / 60);
    switch (r.srcSkill[fd.src]) {
      case 'restore': {
        // 때릴 때 검들이 범위 끝까지 뻗었다가 돌아온다
        const since = fd.interval - fd.timer;
        const hit = fd.count < fullCount(r, 'restore', fd) ? clamp(1 - since / 22) : 0;
        const out = Math.sin(clamp(since / 22) * Math.PI) * (hit > 0);
        floorSigil(r, 'ether', px, FLOOR + 2, 84, f * 0.012, 0.6);
        r.ellipse(px, FLOOR + 3, fd.range, fd.range * 0.05, ETHER, 1.6, 0.28);
        if (hit > 0) {
          const g = easeOut(clamp(since / 14));
          floorSigil(r, 'ether', px, FLOOR + 3, fd.range * g, f * 0.03, hit, 0.07);
          r.ellipse(px, FLOOR + 3, fd.range * g, fd.range * g * 0.07, '#e8f8ff', 5 * hit + 1, hit);
        }
        for (let k = 0; k < 6; k++) {
          const a = f * 0.03 + (k / 6) * TAU;
          const d = 62 + out * (fd.range - 90);
          const [sx, up] = [px + Math.cos(a) * d, 50 + Math.sin(a) * (9 + out * 14)];
          if (out > 0) stamp(r, sprite('cut'), mix(px, sx, 0.6), sy(up), Math.abs(sx - px) * 0.8, 14, 0, hit * 0.7);
          r.drawSword(sx, sy(up), 0, 62 + out * 26, 0.42 + 0.16 * Math.sin(a) + out * 0.4);
        }
        break;
      }
      case 'infinite': {
        // 보스를 겨눈 검들이 돌다가, 때릴 때 한꺼번에 찌른다
        const since = fd.interval - fd.timer;
        const hit = fd.count < fullCount(r, 'infinite', fd) ? clamp(1 - since / 18) : 0;
        const pull = clamp((10 - fd.timer) / 10) * 26 - Math.sin(hit * Math.PI) * 78;
        for (let k = 0; k < 8; k++) {
          const a = f * 0.035 + (k / 8) * TAU;
          const d = 168 + 8 * Math.sin(f * 0.07 + k * 2) + pull;
          const [sx, y0] = [bx + Math.cos(a) * d, sy(112 + Math.sin(a) * d * 0.62)];
          const aim = Math.atan2(sy(112) - y0, bx - sx);
          if (hit > 0) stamp(r, sprite('cut'), sx - Math.cos(aim) * 40, y0 - Math.sin(aim) * 40, 130, 16, aim, hit * 0.7);
          r.drawSword(sx, y0, aim + Math.PI / 2, 96, 0.66 + hit * 0.3);
        }
        break;
      }
      case 'storm':
        for (let k = 0; k < 12; k++) {
          const a = -f * 0.11 + (k / 12) * TAU;
          const d = fd.range * (0.55 + 0.45 * hash(k));
          const y = 30 + hash(k + 7) * 170;
          r.drawSword(x + Math.cos(a) * d, sy(y + Math.sin(a) * 18), Math.PI / 2 + 0.2, 72, 0.2 + 0.14 * Math.sin(a));
        }
        floorSigil(r, 'ether', x, sy(6), fd.range, -f * 0.02, 0.35, 0.1);
        for (let k = 0; k < 3; k++) {
          const s = fd.range * (0.7 + k * 0.2);
          ctx.save();
          ctx.translate(x, sy(50 + k * 66));
          ctx.scale(1, 0.2);
          ctx.rotate(-f * 0.16 + k * 2);
          ctx.globalAlpha = 0.3;
          ctx.drawImage(sprite('slash'), -s, -s, s * 2, s * 2);
          ctx.restore();
        }
        break;
      case 'ruefe': {
        // 등 뒤에 선 검진. 때릴 때마다 검이 번갈아 뻗고, 키를 떼면 넓게 퍼지며 끝난다
        const end = !fd.channel;
        const last = end ? clamp(fd.count / 8) : 1;
        const d = (end ? 210 - fd.count * 4 : 128) + pulse * 5;
        const cy = sy(snap.player.y + 78);
        ctx.save();
        ctx.translate(x, cy);
        ctx.rotate(f * 0.012);
        ctx.globalAlpha = 0.5 * last;
        ctx.drawImage(sprite('sigil'), -d, -d, d * 2, d * 2);
        ctx.restore();
        r.drawGlow('ether', x, cy, d, 0.3 * last);
        for (let k = 0; k < 12; k++) {
          const a = f * 0.03 + (k / 12) * TAU;
          const jab = (k + fd.count) % 3 === 0 ? Math.sin(pulse * Math.PI) : 0;
          const far = d + 14 + jab * 60;
          const y0 = Math.min(cy + Math.sin(a) * far, FLOOR - 20);
          if (jab > 0.1) stamp(r, sprite('cut'), x + Math.cos(a) * far * 0.8, mix(cy, y0, 0.8), 150, 16, a, jab * 0.7 * last);
          r.drawSword(x + Math.cos(a) * far, y0, a + Math.PI / 2, 78, (0.55 + jab * 0.4) * last);
        }
        break;
      }
      case 'ruin': {
        floorSigil(r, 'ether', x, FLOOR + 3, fd.range, f * 0.008, 0.25 + ready * 0.35, 0.05);
        const n = 9;
        for (let k = 0; k < n; k++) {
          const sx = x + ((k + 0.5) / n - 0.5) * fd.range * 1.9;
          const fall = firing ? clamp(pulse * 1.6 + hash(k + fd.count) * 0.4) : 0;
          if (firing && fall < 1) {
            ctx.globalAlpha = 0.35;
            ctx.drawImage(sprite('beam'), sx - 13, sy(mix(620, 110, fall)), 26, 260);
          } else if (!firing) {
            // 떨어질 자리와 칼끝에 빛이 맺힌다
            r.drawGlow('ether', sx, sy(272 + hash(k + i) * 60), 20 + ready * 14, 0.6 * ready);
            r.streak(sx, sy(262 + hash(k + i) * 60), sx, FLOOR, 1.6, 0.3 * ready * ready, ETHER);
          }
          if (fall >= 1) stamp(r, sprite('flare'), sx, FLOOR - 6, 110, 60, 0, 0.6 * (1 - pulse));
          r.drawSword(sx, sy(mix(330 + hash(k + i) * 60, 52, fall)), Math.PI, 126, (firing ? 0.7 : 0.6) * clamp(ready * 1.6));
        }
        break;
      }
      case 'marker': {
        const y = sy(mix(46, 560, clamp(fd.timer / 54)));
        const w = fd.range * 0.8;
        r.drawGlow('ether', x, y - 10, 70, 0.5);
        for (const [side, top, low] of [[-1, '#d8f4ff', '#5fb4ff'], [1, '#7cc4ff', '#2c6fdc']]) {
          for (const [tip, color] of [[-62, top], [44, low]]) {
            ctx.globalAlpha = 0.75;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(x, y + tip);
            ctx.lineTo(x + side * w, y - 12);
            ctx.lineTo(x, y - 4);
            ctx.fill();
          }
        }
        r.streak(x, y - 150, x, y - 50, 7, 0.6, '#b8e8ff');
        ctx.globalAlpha = 1;
        r.ellipse(x, FLOOR + 3, fd.range, 5, ETHER, 2, 0.5);
        break;
      }
      case 'maestro': {
        if (!firing) {
          // 필드 3개가 같은 검진을 공유하므로 가장 먼저 터질 것만 그린다
          if (snap.fields.some((o, j) => o && j !== i && o.src === fd.src && o.timer < fd.timer)) break;
          for (let k = 0; k < 13; k++) {
            const a = Math.PI + (k / 12) * Math.PI;
            r.drawSword(x + Math.cos(a) * 290, sy(70) + Math.sin(a) * 250, a + Math.PI / 2, 110, 0.12 + 0.2 * ready);
          }
          break;
        }
        for (let k = 0; k < 5; k++) {
          const n = k + fd.count * 5;
          const cx = x + (hash(n) - 0.5) * 760;
          const cy = sy(60 + hash(n + 1) * 260);
          const a = (hash(n + 2) - 0.5) * 1.6;
          const l = 190 + hash(n + 3) * 170;
          stamp(r, sprite('cut'), cx, cy, l * 2, 34, a, 0.6);
        }
        break;
      }
      case 'einheit': {
        const drop = firing ? 1 : easeOut(clamp(1 - fd.timer / 71));
        if (firing) {
          ctx.globalAlpha = 0.45;
          ctx.drawImage(sprite('beam'), x - 170, r.top, 340, FLOOR - r.top);
          stamp(r, sprite('flare'), x, FLOOR - 4, 420, 170, 0, 0.5);
          floorSigil(r, 'ether', x, FLOOR + 2, 330, f * 0.02, 0.6, 0.1);
          r.ellipse(x, FLOOR, 200 + (fd.count % 6) * 40, 22, ETHER, 4, 0.4);
        }
        r.drawSword(x, mix(-240, FLOOR - 235, drop), Math.PI, 520, 0.32 + drop * 0.2);
        break;
      }
      case 'territory':
        floorSigil(r, 'ether', x, FLOOR + 3, fd.range * 0.95, f * 0.01, 0.4, 0.06);
        for (let k = 0; k < 8; k++) {
          const sx = x + ((k + 0.5) / 8 - 0.5) * fd.range * 1.7;
          r.drawSword(sx, sy(44 + pulse * 26), Math.PI + (k - 3.5) * 0.06, 86, 0.32);
        }
        break;
      default:
        r.ellipse(x, FLOOR + 3, Math.max(fd.range, 40), 12, ETHER, 2, 0.25 + pulse * 0.3);
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

// ── 켜져 있는 버프와 이동 ──

/** 켜는 순간 머리 위에 떠오르는 문장. 극딜처럼 잇달아 켜면 양옆으로 늘어선다. */
export const EMBLEM_LIFE = 44;
export function drawEmblem(r, { skill, slot }, age, p) {
  const color = BUFF_COLOR[skill];
  const t = clamp(age / EMBLEM_LIFE);
  const side = slot % 2 ? 1 : -1;
  const x = p.x + side * Math.ceil(slot / 2) * 62;
  const y = sy(p.y + 128 - Math.ceil(slot / 2) * 7) - easeOut(t) * 14;
  const size = 80 * (age < 7 ? mix(1.7, 1, easeOut(age / 7)) : 1);
  const a = clamp(age / 4) * clamp((1 - t) * 2.6);
  r.ctx.save();
  r.drawGlow(color, x, y, 62, 0.4 * a);
  stamp(r, sprite(skill, color), x, y, size, size, 0, a);
  r.ctx.globalCompositeOperation = 'lighter';
  if (age < 12) stamp(r, sprite('flare', color), x, y, 150 * easeOut(age / 12), 150 * easeOut(age / 12), 0.3, (1 - age / 12) * 0.7);
  r.ctx.restore();
}

/** 끝나기 1초 전부터 깜빡인다. */
const lasting = (r, left) => (left < 60 ? 0.55 + 0.35 * Math.sin(r.f * 0.35) : 1);

/** 켜져 있는 버프의 스킬 id와 세기 */
export function activeBuffs(r, p) {
  const on = {};
  for (const b of p.buffs ?? []) if (b) on[r.cls.skills[b.key]?.id] = lasting(r, b.left);
  return on;
}

/** 몸 뒤에 두는 표시: 풀드라이브의 회로, 레이스 오브 갓의 햇살 */
export function drawBuffsBack(r, p, y, on) {
  const { ctx, f } = r;
  if (!on.overdrive && !on.race_of_god) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (on.overdrive && p.y < 90) {
    const w = 62;
    ctx.save();
    ctx.translate(p.x, FLOOR + 3);
    ctx.scale(1, 0.27);
    ctx.globalAlpha = 0.9 * on.overdrive;
    ctx.drawImage(sprite('circuit'), -w, -w, w * 2, w * 2);
    ctx.restore();
    // 회로를 따라 바깥으로 흐르는 빛
    for (let k = 0; k < 6; k++) {
      const u = (f * 0.03 + hash(k)) % 1;
      const [q, d] = [(k / 6) * TAU, mix(22, 50, u)];
      r.streak(p.x + Math.cos(q) * d - 4, FLOOR + 3 + Math.sin(q) * d * 0.27, p.x + Math.cos(q) * d + 4, FLOOR + 3 + Math.sin(q) * d * 0.27, 2, Math.sin(u * Math.PI) * on.overdrive, '#ffffff');
    }
  }
  if (on.race_of_god) {
    const cy = y - (p.crouching ? 24 : 46);
    for (let k = 0; k < 8; k++) {
      const q = (k / 8) * TAU + f * 0.006;
      const [a, b] = [27, k % 2 ? 38 : 48];
      r.streak(p.x + Math.cos(q) * a, cy + Math.sin(q) * a, p.x + Math.cos(q) * b, cy + Math.sin(q) * b, 2.4, 0.8 * on.race_of_god, '#ffd884');
    }
  }
  ctx.restore();
}

/** 몸 앞에 두는 표시: 여신의 축복은 머리 위의 고리 */
export function drawBuffsFront(r, p, y, on) {
  if (!on.blessing) return;
  const { ctx, f } = r;
  const top = y - (p.crouching ? 50 : 84) + Math.sin(f * 0.06);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  r.ellipse(p.x, top, 15, 4.2, PALETTES.gold[1], 4, 0.45 * on.blessing);
  r.ellipse(p.x, top, 15, 4.2, PALETTES.gold[2], 1.5, on.blessing);
  ctx.restore();
}

/** 오라 웨폰을 켠 동안 드는 검: 날을 따라 푸른 기운이 타오른다. 넘실거리게 세 장을 돌려 쓴다. */
export function auraBlades(blade) {
  return [0, 1, 2].map((n) => {
    const c = makeCanvas(blade.width, blade.height);
    const x = c.getContext('2d');
    for (const [color, w, alpha] of [['#1f6bff', 28, 0.85], ['#58b6ff', 23, 0.9], ['#e6f7ff', 16.5, 1]]) {
      x.fillStyle = color;
      x.globalAlpha = alpha;
      x.beginPath();
      x.moveTo(28, 0);
      for (const side of [1, -1]) {
        for (let i = 0; i <= 14; i++) {
          const u = side > 0 ? i / 14 : 1 - i / 14;
          const lick = 0.82 + 0.18 * Math.sin(u * 10 + n * 2.1 + side);
          x.lineTo(28 + side * w * lick * Math.min(1, u * 5) * (1 - u * 0.35), 2 + u * 150);
        }
      }
      x.fill();
    }
    x.globalAlpha = 1;
    x.drawImage(blade, 0, 0);
    return c;
  });
}

/** 블링크: 떠난 자리와 도착한 자리를 잇는 빛줄기 */
export function drawBlink(r, { x0, y0, x, y }, age) {
  const t = clamp(age / 30);
  const go = easeOut(clamp((age + 1) / 7));
  const a = 1 - t;
  const [cy0, cy] = [sy(y0 + 36), sy(y + 36)];
  const [dx, dy] = [x - x0, cy - cy0];
  const q = Math.atan2(dy, dx);
  const far = Math.hypot(dx, dy);
  const { ctx } = r;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const [h, alpha] of [[60, 0.45], [22, 1]]) stamp(r, sprite('cut'), x0 + (dx * go) / 2, cy0 + (dy * go) / 2, far * go + 70, h * (1 - t * 0.8), q, a * alpha);
  // 줄기를 따라 도착한 쪽으로 몰리는 조각
  for (let k = 0; k < 12; k++) {
    const u = clamp((hash(k) * 0.7 + t * 1.3) ** 0.8);
    const off = (hash(k + 5) - 0.5) * 52 * (1 - u);
    stamp(r, sprite('gem'), x0 + dx * u, cy0 + dy * u + off, 7, 24, q + Math.PI / 2, a * 0.9);
  }
  // 떠난 자리는 좁아지며 닫히고, 도착한 자리는 넓게 열린다
  r.ellipse(x0, cy0, 30 * (1 - go), 52, ETHER, 3, a);
  r.ellipse(x, cy, 14 + 40 * go, 30 + 34 * go, '#e4f7ff', 5 * a + 0.5, a * go);
  stamp(r, sprite('flare'), x, cy, 190 * go, 190 * go, 0.3, a * a * go);
  ctx.globalAlpha = 0.7 * a * go;
  ctx.drawImage(sprite('beam'), x - 24 * a, cy - 190, 48 * a, 226);
  ctx.restore();
}

/** 페더: 떠난 자리에서는 깃털이 터지고, 나타난 자리에는 모여든다. 그 사이는 지나지 않으므로 비워 둔다. */
export function drawFeathers(r, { x0, y0, x, y }, age) {
  const { ctx } = r;
  const dir = Math.sign(x - x0) || 1;
  const t = clamp(age / 40);
  const go = easeOut(clamp((age + 1) / 8));
  ctx.save();
  // 떠난 자리: 바깥으로 튀었다가 가라앉는다
  for (let k = 0; k < 16; k++) {
    const q = (k / 16) * TAU + hash(k) * 0.5;
    const far = (26 + 46 * hash(k + 3)) * easeOut(clamp((age + 2) / 16));
    const l = 34 + 22 * hash(k + 8);
    const sway = Math.sin(age * 0.14 + k * 2.1);
    stamp(r, sprite('feather', k % 3 ? 'ether' : 'spirit'), x0 + Math.cos(q) * far + sway * 6, sy(y0 + 36) + Math.sin(q) * far * 0.9 + t * t * 46, l, l * 0.3, q + sway * 0.4, clamp((1 - t) * 1.7) * 0.95);
  }
  // 나타난 자리: 뒤쪽에서 몸으로 모여든다
  for (let k = 0; k < 10; k++) {
    const u = easeOut(clamp((age + 1 - k * 0.5) / 13));
    const q = (hash(k + 20) - 0.5) * 2.4 + (dir > 0 ? 0 : Math.PI);
    const far = (72 + 30 * hash(k + 5)) * (1 - u) + 14;
    stamp(r, sprite('feather', k % 2 ? 'ether' : 'spirit'), x + Math.cos(q) * far, sy(y + 38) + Math.sin(q) * far, 46, 13, q, Math.sin(u * Math.PI) * 0.95);
  }
  ctx.globalCompositeOperation = 'lighter';
  const a = clamp(1 - age / 16);
  r.ellipse(x0, sy(y0 + 36), 26 * (1 - go), 48, ETHER, 2.5, a);
  r.ellipse(x, sy(y + 36), 12 + 26 * go, 26 + 24 * go, '#e4f7ff', 3.5 * a + 0.5, a * go);
  stamp(r, sprite('flare'), x, sy(y + 36), 130 * go, 130 * go, 0.3, a * a * go * 0.8);
  ctx.restore();
}
