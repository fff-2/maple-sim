// 메뉴, VS, 결과 화면에 크게 서는 캐릭터. 몸은 전투와 같은 그림(player.js)이고, 여기서는 자세와 빛만 더한다.
import { makeCanvas, TAU } from './kit.js';
import { LOOKS, makeBlade, playerFigure, playerGradients } from './player.js';

/** 크게 선 자세. 값의 뜻은 player.js의 bodyPose와 같다 */
export const POSES = {
  ready: { legs: [[-13, -14, -19, -4], [13, -15, 13, -4]], hand: [19, -31, 0.82], free: [-15, -31], sx: 1, sy: 1, lean: 0.1 },
  rest: { legs: [[-7, -13, -10, -4], [7, -13, 9, -4]], hand: [14, -37, -0.72], free: [-13, -25], sx: 1, sy: 1, lean: -0.04 },
  raise: { legs: [[-9, -13, -14, -4], [9, -13, 11, -4]], hand: [14, -62, 0.24], free: [-15, -27], sx: 1, sy: 1, lean: -0.06 },
  kneel: { legs: [[-9, -8, -20, -3], [13, -14, 11, -3]], hand: [20, -27, 2.95], free: [-9, -20], sx: 1, sy: 0.9, lean: 0.3 },
};

const LONG_AGO = -1e9;
/** 멈춘 그림의 시각. 눈을 뜨고 있는 때다 */
export const IDLE = 60;
/** 발에서 이만큼 떨어진 곳까지 그린다 (몸의 단위) */
const REACH = { side: 96, up: 128, down: 24 };

/** 몸과 빛을 겹칠 때 쓰는 화면 크기의 종이 두 장. 모든 캐릭터가 번갈아 쓴다 */
const sheets = [makeCanvas(1, 1), makeCanvas(1, 1)];

function sheet(i, w, h) {
  const c = sheets[i];
  if (c.width < w || c.height < h) [c.width, c.height] = [Math.max(c.width, w), Math.max(c.height, h)];
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

export class Figure {
  constructor(id, cls) {
    const look = LOOKS[id];
    const probe = sheets[0].getContext('2d');
    const lin = (x0, y0, x1, y1, ...stops) => {
      const g = probe.createLinearGradient(x0, y0, x1, y1);
      stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
      return g;
    };
    /** player.js가 렌더러에서 읽는 값만 흉내 낸다 */
    this.rig = {
      look, cls, f: 1, grad: playerGradients(lin, look), bladeImg: makeBlade(look, 5), tied: null,
      upAt: LONG_AGO, flashAt: LONG_AGO, landedAt: LONG_AGO, tookOffAt: LONG_AGO,
    };
  }

  /**
   * (x, y)에 발을 두고 k배로 그린다.
   * p: {facing, pose, act, ...}, f: 머리와 목도리가 움직이는 시각(프레임), fill: 이 색 하나로만 칠한다,
   * line: 몸을 따라 두르는 흰 테두리의 굵기(몸의 단위), turn: 몸 전체의 기울기
   */
  paint(ctx, p, { x, y, k, f = IDLE, fill = null, line = 0, turn = 0 }) {
    const { width: W, height: H } = ctx.canvas;
    const edge = Math.ceil(line * k) + 2; // 화면 밖까지 조금 더 그려야 테두리가 화면 끝에 생기지 않는다
    const left = Math.max(-edge, Math.floor(x - REACH.side * k));
    const top = Math.max(-edge, Math.floor(y - REACH.up * k));
    const w = Math.min(W + edge, Math.ceil(x + REACH.side * k)) - left;
    const h = Math.min(H + edge, Math.ceil(y + REACH.down * k)) - top;
    if (w <= 0 || h <= 0) return;
    const body = sheet(0, w, h);
    body.save();
    body.translate(x - left, y - top);
    body.rotate(turn);
    body.scale(k, k);
    Object.assign(this.rig, { ctx: body, f });
    playerFigure(this.rig, { vx: 0, vy: 0, x: 0, facing: 1, grounded: true, stun: 0, dash_left: 0, fallen: 0, rolling: 0, ...p }, 0, 0, 1);
    if (!fill && !p.fallen && !p.rolling) {
      // 등 쪽을 사선 하나로 어둡게 나눈다
      body.scale(p.facing < 0 ? -1 : 1, 1);
      body.globalCompositeOperation = 'source-atop';
      body.fillStyle = 'rgba(14,4,22,.34)';
      body.beginPath();
      for (const [px, py] of [[10, -130], [-22, 30], [-140, 30], [-140, -130]]) body.lineTo(px, py);
      body.fill();
    }
    body.restore();
    if (fill) {
      body.globalCompositeOperation = 'source-in';
      body.fillStyle = fill;
      body.fillRect(0, 0, w, h);
    }
    if (line) this.#outline(ctx, w, h, left, top, line * k);
    ctx.drawImage(sheets[0], 0, 0, w, h, left, top, w, h);
  }

  /** 몸의 모양을 희게 칠해 둘레로 조금씩 밀어 그린다. */
  #outline(ctx, w, h, left, top, r) {
    const white = sheet(1, w, h);
    white.drawImage(sheets[0], 0, 0, w, h, 0, 0, w, h);
    white.globalCompositeOperation = 'source-in';
    white.fillStyle = '#fff';
    white.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      ctx.drawImage(sheets[1], 0, 0, w, h, left + Math.cos(a) * r, top + Math.sin(a) * r, w, h);
    }
  }

  /** 체력바 옆의 얼굴. mood: calm, hurt(맞거나 쓰러짐), lost(라운드를 짐) */
  portrait(canvas, facing, mood = 'calm') {
    const ctx = canvas.getContext('2d');
    const k = canvas.height / 34;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const [turn, drop] = { calm: [0, 0], hurt: [-0.1, 0], lost: [0.2, 5] }[mood];
    const x = canvas.width / 2 - facing * (1 + turn * 55) * k; // 고개를 기울여도 얼굴이 가운데에 남게 한다
    this.paint(ctx, { facing, pose: POSES.rest, fierce: mood === 'calm', wince: mood !== 'calm' }, { x, y: (77 + drop) * k, k, turn: facing * turn });
  }
}
