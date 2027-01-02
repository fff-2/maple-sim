// 맞힌 뒤의 짧은 알림: 2연타, 반격, 끊기, 막기 뚫음. 확정된 사건만 읽으므로 되감아도 두 번 뜨지 않는다.
import { t } from '../i18n/lang.js';

const TEXT = { combo: t('2연타'), punish: t('반격'), stuff: t('끊기'), crush: t('막기 뚫음') };
/** 1타와 2타로 보는 간격, 맞기 직전의 모습으로 볼 수 있는 간격 (프레임) */
const COMBO_GAP = 70;
const JUST_BEFORE = 6;
const KEEP = 40;

export class Calls {
  constructor(rules) {
    this.skills = rules.class.skills;
    this.reset();
  }

  reset() {
    this.done = 0; // 여기까지의 사건은 읽었다
    this.looks = []; // 지난 화면의 [프레임, 두 사람의 모습]
    this.cast = [null, null]; // 마지막으로 확정된 시전
    this.landed = [null, null]; // 마지막으로 닿은 공격
  }

  /** 새로 확정된 알림 [{who: 맞힌 쪽, text}] */
  read(snap) {
    const calls = [];
    for (const [frame, e] of snap.events) {
      if (frame <= this.done || frame > snap.settled) continue;
      const id = this.skills[e.skill]?.id;
      if (e.kind === 'cast') this.cast[e.who] = { id, frame, skill: e.skill };
      if (e.kind === 'hit') {
        const text = TEXT[this.#kind(frame, e)];
        if (text) calls.push({ who: 1 - e.who, text });
        this.cast[e.who] = null; // 하던 동작이 끊긴다
      }
      if (e.kind === 'hit' || e.kind === 'block') this.landed[1 - e.who] = { id, frame, hit: e.kind === 'hit' };
    }
    this.done = Math.max(this.done, snap.settled);
    const look = snap.players.map(({ act }, i) => ({ act, guarding: snap.guarding[i] }));
    this.looks = [...this.looks.filter(([f]) => f < snap.frame && f > snap.frame - KEEP), [snap.frame, look]];
    return calls;
  }

  /** 막고 있었는지와 후딜은 그때 화면에 보인 모습(looks)으로 가린다. 연결이 느리면 늦게 안 막기를 놓쳐 '막기 뚫음'이 드물게 빠진다. */
  #kind(frame, { who, skill }) {
    const id = this.skills[skill].id;
    const before = this.looks.findLast(([f]) => f < frame && f >= frame - JUST_BEFORE)?.[1][who];
    const cast = this.cast[who];
    if (id === 'heavy' && before?.guarding && cast?.id === 'guard') return 'crush';
    if (cast?.id === 'heavy' && frame - cast.frame < this.skills[cast.skill].startup) return 'stuff';
    if (before?.act?.phase === 'recovery' && before.act.skill === cast?.skill && cast.id !== 'guard') return 'punish';
    const last = this.landed[1 - who];
    return id === 'follow' && last?.hit && last.id === 'attack' && frame - last.frame < COMBO_GAP ? 'combo' : '';
  }
}
