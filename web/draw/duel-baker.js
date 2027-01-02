// 크게 선 캐릭터를 한 장씩 그리는 일꾼(Worker). 화면을 움직이는 쪽이 기다리지 않게 따로 돈다.
import { Figure } from './duel-figure.js';
import { makeCanvas } from './kit.js';

const people = {};

/** who: player.js의 LOOKS 이름, w와 h: 종이의 크기, p와 look: Figure.paint에 넘길 값, mark: 얼굴에 물음표를 적는다 */
export function bake({ who, w, h, p, look, mark }) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  (people[who] ??= new Figure(who, null)).paint(ctx, p, look);
  if (mark) question(ctx, look);
  return c;
}

/** 아직 모르는 상대의 얼굴에 적는 물음표 */
function question(ctx, { x, y, k }) {
  ctx.save();
  ctx.translate(x, y - 58 * k);
  ctx.scale(k, k);
  ctx.strokeStyle = ctx.fillStyle = '#fff';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, -5, 6.4, Math.PI * 1.05, Math.PI * 2.3);
  ctx.quadraticCurveTo(0, 2.6, 0, 7);
  ctx.stroke();
  ctx.beginPath();
  for (const [px, py] of [[-2.4, 10], [3.2, 10], [2.4, 15], [-3.2, 15]]) ctx.lineTo(px, py);
  ctx.fill();
  ctx.restore();
}

/** 일꾼에게 한 장씩 맡긴다. 일꾼을 쓸 수 없는 브라우저에서는 여기서 그린다. */
export class Baker {
  constructor() {
    /** 차례를 기다리는 일 {job, done, result}과 지금 그리는 일 */
    this.queue = [];
    this.busy = null;
    if (!globalThis.OffscreenCanvas) return;
    this.worker = new Worker(new URL('./duel-baker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      this.busy.done(data);
      this.#next();
    };
    this.worker.onerror = () => {
      this.worker = null;
      for (const { job, done } of [this.busy, ...this.queue]) done(bake(job));
      this.queue = [];
    };
  }

  /** 그린 그림을 돌려주는 Promise. 바로 쓸 것이면 rush로 앞당긴다 */
  paint(job) {
    if (!this.worker) return Promise.resolve(bake(job));
    const entry = { job };
    entry.result = new Promise((done) => { entry.done = done; });
    this.queue.push(entry);
    if (!this.busy) this.#next();
    return entry.result;
  }

  /** 미리 그려 두려던 일보다 먼저 하게 한다 */
  rush(result) {
    const i = this.queue.findIndex((entry) => entry.result === result);
    if (i > 0) this.queue.unshift(...this.queue.splice(i, 1));
    return result;
  }

  #next() {
    this.busy = this.queue.shift() ?? null;
    if (this.busy) this.worker.postMessage(this.busy.job);
  }
}

if (!globalThis.document) {
  globalThis.onmessage = ({ data }) => {
    const image = bake(data).transferToImageBitmap();
    postMessage(image, [image]);
  };
}
