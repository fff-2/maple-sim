// AI와 봇이 고른 행동을 최근 것부터 쌓아 보여준다. 격투게임 연습 모드의 입력 기록과 같다.

import { t, tn } from '../i18n/lang.js';

const TICK_HZ = 60;
const ROWS = 8;
/** 행동과 행동 사이의 이보다 짧은 대기는 적지 않는다 */
const SHORT_WAIT = 12;
/** 누르고 있는 행동은 시간을, 나머지는 횟수를 적는다 */
const HELD = {
  move_left: ['←', t('이동')], move_right: ['→', t('이동')], crouch: ['↓', t('엎드리기')], idle: ['·', t('대기')],
  stun: ['×', t('경직')], respawn: ['×', t('쓰러짐')],
};
const PRESSED = { jump: ['↑', t('점프')], air_jump: ['↗', t('공중 점프')], up_jump: ['⇑', t('윗점프')], interact: ['◆', t('제단 누르기')] };

export class ActionHistory {
  /** @param actions sim.actions_json(), @param skills 직업의 스킬 목록 */
  constructor(root, actions, skills) {
    this.root = root;
    this.keys = Object.fromEntries(actions.map((a) => [a.id, a.key]));
    this.skills = Object.fromEntries(actions.filter((a) => a.skill !== null).map((a) => [a.key, tn(skills[a.skill].name).replace(/ VI$|Ⅵ$/, '')]));
    this.clear();
  }

  clear() {
    this.rows = [];
    this.now = null;
    this.draw();
  }

  /** 틱마다 부른다. `action`은 이 틱에 새로 고른 행동(없으면 -1), `player`는 고르기 직전의 상태다. */
  tick(action, player) {
    if (action >= 0) this.#decide(this.#kind(this.keys[action], player));
    if (this.now && this.now.kind in HELD) this.now.frames++;
  }

  /** 화면에 적을 이름. 앞 행동이 끝나기를 기다리는 중이면 `null`. */
  #kind(key, p) {
    if (key === 'jump') return p.grounded ? 'jump' : 'air_jump';
    if (key !== 'idle') return key;
    if (p.respawn > 0) return 'respawn';
    if (p.stun > 0) return 'stun';
    return p.act !== null || p.dash_left > 0 ? null : 'idle';
  }

  #decide(kind) {
    if (kind === null || (this.now?.kind === kind && kind in HELD)) return;
    if (this.now?.kind === 'idle' && this.now.frames < SHORT_WAIT) this.rows.shift();
    const last = this.rows[0];
    if (last?.kind === kind) {
      last.times++;
      this.now = last;
      return;
    }
    this.now = { kind, times: 1, frames: 0 };
    this.rows.unshift(this.now);
    this.rows.length = Math.min(this.rows.length, ROWS + 1); // 짧은 대기를 지워도 줄이 모자라지 않게 하나 더 둔다
  }

  draw() {
    const shown = this.rows.filter((r) => r.kind !== 'idle' || r.frames >= SHORT_WAIT).slice(0, ROWS);
    const lines = shown.map((r) => {
      const [mark, name] = HELD[r.kind] ?? PRESSED[r.kind] ?? ['●', this.skills[r.kind]];
      return [mark, name, r.kind in HELD ? t('{0}초', (r.frames / TICK_HZ).toFixed(1)) : r.times > 1 ? `×${r.times}` : ''];
    });
    const text = JSON.stringify(lines);
    if (text === this.drawn) return;
    this.drawn = text;
    this.root.replaceChildren(...lines.map((parts) => {
      const row = document.createElement('li');
      row.append(...parts.map((part) => Object.assign(document.createElement('span'), { textContent: part })));
      return row;
    }));
  }
}
