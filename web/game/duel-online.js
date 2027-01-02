// 온라인 대전의 준비 화면: 코드를 만들고 주고받아 연결될 때까지. 연결되면 start(내 자리, 연결)를 부른다.
import { t } from '../i18n/lang.js';
import { findCode, Link, WAIT } from './duel-link.js';

const $ = (id) => document.getElementById(id);
/** 초대 링크로 보낼 주소 */
const here = () => {
  const url = new URL(location.href);
  url.searchParams.delete('in'); // 틀 안의 주소 (duel-frame.js)
  url.hash = '';
  return url.href.split('#')[0];
};

const PROBLEMS = {
  self: t('내 코드입니다. 상대가 보낸 코드를 붙여 넣으세요.'),
  broken: t('코드를 읽을 수 없습니다. 잘리지 않았는지 확인하세요.'),
  version: t('상대와 게임 버전이 다릅니다. 둘 다 새로고침한 뒤 코드를 새로 만드세요.'),
};

/** waiting이면 기다리는 동안 움직이는 표시를 함께 보인다 */
function status(text, { bad = false, waiting = false } = {}) {
  $('status').textContent = text;
  $('status').classList.toggle('bad', bad);
  $('status').classList.toggle('waiting', waiting);
  if (text) $('status').scrollIntoView({ block: 'nearest' });
}

/** 초대하는 사람(host), 링크로 들어온 사람(guest), 둘 다 코드만 주고받으면 되는 때(both) */
function setRole(role, title) {
  $('online').dataset.role = role;
  $('send-title').textContent = title;
}

export class Online {
  /** @param rules 규칙이 같은지 견주는 값, open: 이 화면을 연다, start: 연결됐을 때 부른다 */
  constructor({ rules, open, start }) {
    Object.assign(this, { rules, open, start });
    this.link = null;
    this.joining = false;
    /** 내 코드를 상대에게 보냈는지. 다음 할 일을 알려 주는 데만 쓴다 */
    this.sent = false;
    /** 코드를 보내지 않고 연결을 눌렀을 때 한 번 알렸는지. 다른 방법으로 보냈을 수 있으니 다음에는 막지 않는다 */
    this.warned = false;
    const changed = () => {
      if (!this.joining) status('');
      const { value } = $('peer-code');
      const code = findCode(value);
      $('peer-note').textContent = !value.trim() ? '' : !code ? PROBLEMS.broken : code === this.link?.code ? PROBLEMS.self : '';
      this.#mark();
    };
    // 좁은 화면에서 접어 둔 단계도 눌러서 펼칠 수 있다
    for (const li of $('online').querySelectorAll('li')) li.addEventListener('click', () => li.classList.add('open'));
    $('copy-link').addEventListener('click', (e) => this.#copy(`${here()}#${this.link.code}`, e.currentTarget, t('초대 링크 복사')));
    $('copy-code').addEventListener('click', (e) => this.#copy(this.link.code, e.currentTarget, t('코드만 복사')));
    $('my-code').addEventListener('focus', (e) => e.currentTarget.select());
    $('my-code').addEventListener('copy', () => {
      this.sent = true;
      this.#mark();
    });
    $('peer-code').addEventListener('input', changed);
    $('paste').hidden = !navigator.clipboard?.readText;
    $('paste').addEventListener('click', async () => {
      try {
        $('peer-code').value = await navigator.clipboard.readText();
        changed();
      } catch {
        $('peer-code').focus();
      }
    });
    $('connect').addEventListener('click', () => this.#connect());
  }

  /** 상대의 코드를 받았는지. 내 코드를 넣은 것은 아니어야 한다 */
  get met() {
    const code = findCode($('peer-code').value);
    return Boolean(code) && code !== this.link?.code;
  }

  /** 화면을 나갈 때 */
  close() {
    this.link?.close();
    this.link = null;
    $('peer-code').value = '';
  }

  /** 초대 링크로 들어왔으면 상대의 코드를 넣어 둔다. */
  invited() {
    const code = findCode(location.hash.slice(1));
    if (!code) return;
    history.replaceState(null, '', location.pathname + location.search);
    this.prepare(code);
  }

  async prepare(peerCode = '', role = peerCode ? 'guest' : 'host') {
    setRole(role, { host: t('친구에게 링크를 보냅니다'), guest: t('먼저 초대한 사람에게 내 코드를 보냅니다'), both: t('새 코드를 상대에게 보냅니다') }[role]);
    this.open();
    $('my-code').value = '';
    $('peer-code').value = peerCode;
    $('peer-note').textContent = '';
    for (const li of $('online').querySelectorAll('li')) li.classList.remove('open');
    $('copy-link').disabled = $('copy-code').disabled = true;
    this.sent = this.joining = this.warned = false;
    status('');
    this.link?.close();
    this.link = null;
    this.#mark();
    try {
      const made = await Link.open(this.rules);
      if ($('online').hidden || this.link) return made.close(); // 만드는 사이에 뒤로 갔다
      this.link = made;
    } catch {
      status(t('이 브라우저에서는 온라인 대전을 할 수 없습니다.'), { bad: true });
      return undefined;
    }
    // 상대가 먼저 시작하면 내가 준비하기 전에 입력이 올 수 있다
    const { early } = Object.assign(this.link, { early: [] });
    this.link.onpacket = (data) => early.length < 64 && early.push(data);
    $('my-code').value = this.link.code;
    $('copy-link').disabled = $('copy-code').disabled = false;
    return this.#mark();
  }

  /** 지금 할 단계의 번호와 버튼만 강조색으로, 끝난 단계에는 체크 표시 */
  #mark() {
    const { role } = $('online').dataset;
    const { met, sent } = this;
    const step = met && (sent || role === 'host') ? 'join' : sent ? 'paste' : 'send';
    const done = { send: sent || step === 'join', paste: met, join: false };
    for (const [name, past] of Object.entries(done)) {
      const li = $('online').querySelector(`li.${name}`);
      const now = name === step;
      li.classList.toggle('past', past && !now);
      if (now && !li.classList.contains('now')) li.scrollIntoView({ block: 'nearest' });
      li.classList.toggle('now', now);
      if (now) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    }
    const button = { send: role === 'host' ? 'copy-link' : 'copy-code', paste: 'paste', join: 'connect' }[step];
    for (const id of ['copy-link', 'copy-code', 'paste', 'connect']) $(id).classList.toggle('primary', id === button);
    $('connect').disabled = !this.link || !met || this.joining;
  }

  async #connect() {
    if (!this.sent && !this.warned && $('online').dataset.role !== 'host') {
      this.warned = true;
      status(t('먼저 1단계의 코드를 상대에게 보내세요. 이미 보냈으면 연결을 다시 누르세요.'), { bad: true });
      return;
    }
    const now = this.link;
    this.joining = true;
    this.#mark();
    status(t('연결하는 중. 상대도 연결을 눌러야 합니다.'), { waiting: true });
    const from = performance.now();
    const count = () => { $('status').dataset.left = Math.max(0, Math.ceil(WAIT / 1000 - (performance.now() - from) / 1000)); };
    count();
    const clock = setInterval(count, 500);
    const { me, error } = await now.connect(findCode($('peer-code').value));
    clearInterval(clock);
    if (this.link !== now) return; // 기다리는 사이에 뒤로 갔다
    this.joining = false;
    if (error === 'failed') {
      await this.prepare('', 'both');
      status(t('연결하지 못했습니다. 코드를 새로 만들었으니 서로 다시 보내 주세요.\n계속 안 되면 다른 와이파이나 데이터로 바꿔 보세요.'), { bad: true });
      return;
    }
    if (error) {
      status(PROBLEMS[error], { bad: true });
      // 링크로 받은 코드가 잘못됐으면 고칠 수 있게 칸을 보여 준다
      if ($('online').dataset.role === 'guest') setRole('both', $('send-title').textContent);
      this.#mark();
      return;
    }
    this.link = null; // 이제 경기가 갖는다
    this.start(me, now);
  }

  async #copy(text, button, label) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      $('my-code').select(); // 권한이 없으면 직접 복사할 수 있게 골라 둔다
      return;
    }
    this.sent = true;
    this.#mark();
    button.textContent = t('복사했습니다');
    setTimeout(() => { button.textContent = label; }, 1500);
  }
}
