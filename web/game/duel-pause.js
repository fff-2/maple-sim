// 일시정지 메뉴. 경기를 멈출지는 duel.js가 정하고, 여기서는 메뉴와 기술표를 여닫기만 한다.
import { t } from '../i18n/lang.js';
import { Picker } from './duel-menu.js';

const $ = (id) => document.getElementById(id);

export class Pause {
  /** on: {online() 멈추지 않는 경기인지, rows() 이번에 보일 줄의 id, open() 열 때, close() 닫을 때, leave() 나갈 때, look(켜짐) 기술과 조작을 여닫을 때} */
  constructor(on) {
    this.on = on;
    this.open = false;
    /** 기술과 조작을 보는 중 */
    this.looking = false;
    this.picker = new Picker($('paused'));
    $('pause').addEventListener('click', () => this.show());
    $('resume').addEventListener('click', () => this.close());
    $('pause-moves').addEventListener('click', () => this.look(true));
    $('quit').addEventListener('click', () => on.leave());
  }

  show() {
    if (this.open) return;
    this.open = true;
    this.on.open();
    const rows = this.on.rows();
    const online = this.on.online();
    $('pause-title').textContent = online ? t('메뉴') : t('일시정지');
    $('pause-note').hidden = !online;
    $('paused').classList.toggle('live', online);
    for (const el of $('paused').querySelectorAll('button')) el.hidden = !rows.includes(el.id);
    $('paused').hidden = false;
    document.body.classList.add('paused');
    this.picker.select(this.picker.items[0], true);
  }

  close() {
    if (!this.open) return;
    if (this.looking) this.look(false);
    this.open = false;
    $('paused').hidden = true;
    document.body.classList.remove('paused');
    document.activeElement?.blur();
    this.on.close();
  }

  look(on) {
    this.looking = on;
    document.body.classList.toggle('looking', on);
    $('menu').hidden = !on;
    this.on.look(on);
    if (!on) this.picker.select(undefined, true);
  }

  /** Esc: 기술표에서는 메뉴로, 메뉴에서는 경기로 */
  back() {
    if (this.looking) this.look(false);
    else if (this.open) this.close();
    else this.show();
  }
}
