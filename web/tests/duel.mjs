// 1대1 대전 페이지를 실제 브라우저로 조작해 보는 점검. 준비와 실행 방법은 smoke.mjs와 같다.
//        node <저장소>/web/tests/duel.mjs http://127.0.0.1:8000/ [스크린샷 폴더]
// 온라인은 한 컴퓨터의 브라우저 둘을 실제 WebRTC로 잇는다. 공유기 너머의 연결은 여기서 확인할 수 없다.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { chromium } = createRequire(join(process.cwd(), 'duel.cjs'))('playwright');
const [url, shots] = process.argv.slice(2);
if (!url) {
  console.error('사용법: node duel.mjs <페이지 주소> [스크린샷 폴더]');
  process.exit(2);
}
if (shots) mkdirSync(shots, { recursive: true });

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, typeof detail === 'string' ? detail : JSON.stringify(detail));
};
const browser = await chromium.launch();
const errors = [];
async function open(options = {}, hash = '') {
  const context = await browser.newContext({ locale: 'ko-KR', viewport: { width: 1280, height: 720 }, ...options });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
  // 휴대전화의 배치는 틀 없이 바로 본다. 틀은 turned()에서 본다
  await page.goto(`${url}duel.html${options.hasTouch ? '?in' : ''}${hash}`);
  await page.waitForFunction(() => window.__duel);
  return page;
}
const shot = (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
const snap = (page) => page.evaluate(() => __duel.snap);
const fighting = (page) => page.waitForFunction(() => __duel.snap?.phase === 'fight');

/** 글이나 버튼이 화면 밖으로 나가거나 겹치지 않는지 */
const overflow = (page, boxes) => page.evaluate((list) => {
  const seen = list.map((s) => [s, document.querySelector(s)]).filter(([, el]) => el?.offsetParent !== null || getComputedStyle(el).position === 'fixed')
    .map(([s, el]) => [s, el.getBoundingClientRect()]).filter(([, r]) => r.width);
  const out = seen.filter(([, r]) => r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1).map(([s]) => `${s} 밖`);
  for (const [i, [a, x]] of seen.entries()) {
    for (const [b, y] of seen.slice(i + 1)) if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) out.push(`${a}와 ${b} 겹침`);
  }
  return out;
}, boxes);

/** 첫 메뉴: 처음 온 사람과 튜토리얼을 마친 사람의 차례, 난이도, 기억 */
async function home() {
  // 화살표나 마우스를 쓰지 않은 첫 Enter와 첫 click()
  const first = await open();
  await first.evaluate(() => {
    localStorage.setItem('duel.tutorial', JSON.stringify(['string', 'guard', 'punish', 'break', 'stop', 'wake', 'leap', 'spar']));
    localStorage.setItem('duel.menu', 'go-online');
  });
  await first.reload();
  await first.waitForFunction(() => window.__duel);
  await first.keyboard.press('Enter');
  check('메뉴: 첫 Enter가 온라인 화면을 열기만 한다', await first.isVisible('#online') && !(await first.isVisible('#home')));
  await first.evaluate(() => {
    localStorage.setItem('duel.tutorial', '["string"]');
    localStorage.setItem('duel.menu', 'go-tutorial');
  });
  await first.reload();
  await first.waitForFunction(() => window.__duel);
  await first.keyboard.press('Enter');
  check('메뉴: 첫 Enter가 단계 고르기를 열기만 한다', await first.isVisible('#lessons') && await first.evaluate(() => !__duel.game));
  await first.reload();
  await first.waitForFunction(() => window.__duel);
  await first.evaluate(() => document.getElementById('go-moves').click());
  await first.waitForTimeout(400);
  check('메뉴: 초점 없이 눌러도 기술표의 장면이 나온다', await first.evaluate(() => __duel.poster.scene.name === 'move' && !document.querySelector('.actor')));
  await first.evaluate(() => { location.hash = 'A'.repeat(100); });
  await first.waitForFunction(() => !document.getElementById('online').hidden && !location.hash, null, { timeout: 3000 });
  check('메뉴: 열어 둔 탭에 초대 링크를 넣어도 온라인 화면이 열린다', (await first.inputValue('#peer-code')).length === 100);
  await first.context().close();

  const page = await open();
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#home .slabs > *')].map((el) => el.id));
  const on = () => page.evaluate(() => document.querySelector('#home .on').id);
  check('메뉴: 처음 오면 튜토리얼이 맨 위이고 골라져 있다', (await rows())[0] === 'go-tutorial' && await on() === 'go-tutorial', await rows());
  check('메뉴: 난이도는 쉬움에서 시작한다', /쉬움/.test(await page.textContent('#go-bot')));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  check('메뉴: 봇 줄에서 좌우 키로 난이도를 바꾼다', await on() === 'go-bot' && /보통/.test(await page.textContent('#go-bot')));
  for (let i = 0; i < 4; i++) await page.click('#level'); // 난이도 넷을 한 바퀴
  check('메뉴: 난이도를 눌러도 경기가 시작되지 않는다', await page.evaluate(() => !__duel.game));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.querySelectorAll('.scene').length === 1 && document.querySelectorAll('.actor').length === 2);
  await shot(page, 'menu-online');
  await page.click('#go-moves');
  await page.evaluate(() => localStorage.setItem('duel.tutorial', JSON.stringify(['string', 'guard', 'punish', 'break', 'stop', 'wake', 'leap', 'spar'])));
  await page.reload();
  await page.waitForFunction(() => window.__duel);
  check('메뉴: 마친 뒤에는 봇이 맨 위이고 마지막에 고른 줄이 골라져 있다', (await rows())[0] === 'go-bot' && await on() === 'go-moves', await rows());
  await page.evaluate(() => __duel.play('bot'));
  check('메뉴: 난이도를 기억해 봇전에 넘긴다', await page.evaluate(() => !__duel.game.spar));
  await page.waitForFunction(() => 180 - __duel.snap.left > 40);
  check('VS: 전투 표시와 나가기를 숨긴다', await page.isVisible('#versus') && !(await page.isVisible('#pause')) && !(await page.isVisible('#hud')));
  await page.keyboard.press('Escape');
  const { left } = await snap(page);
  await shot(page, 'pause-versus');
  await page.click('#pause-moves');
  await page.waitForTimeout(300);
  await shot(page, 'pause-versus-moves');
  check('VS: 멈추고 기술과 조작을 볼 수 있다', await page.isVisible('#demo-view') && !(await page.isVisible('#versus')) && (await snap(page)).left === left);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForFunction((v) => __duel.snap.left < v, left);
  check('VS: 계속하면 VS로 돌아온다', await page.isVisible('#versus') && await page.evaluate(() => document.querySelectorAll('#poster .layer').length === 4 && !document.querySelector('.actor')));
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => !document.getElementById('banner').hidden, null, { timeout: 500 });
  await page.waitForFunction(() => document.getElementById('versus').hidden, null, { timeout: 1000 });
  check('VS: 아무 키나 누르면 갈라지며 라운드 글자로 이어진다', await page.isVisible('#hud') && await page.isVisible('#banner') && await page.evaluate(() => __duel.snap.left > 80));
}

/** 결과: 두 사람의 버튼을 시뮬레이터에 바로 넣어 실제 경기를 끝까지 빨리 돌린다 */
async function results() {
  const page = await open();
  /** 두 라운드를 끝까지. hit: 때리는 쪽, 둘이면 아무도 움직이지 않아 비긴다 */
  const finish = (mode, hit) => page.evaluate(([mode, hit]) => {
    __duel.play(mode);
    const { sim } = __duel.game;
    for (let n = 0; n < 30_000; n++) {
      const s = JSON.parse(sim.snapshot());
      if (s.phase === 'done') break;
      const [a, b] = s.players;
      const near = Math.abs(a.x - b.x) < 180;
      const act = near ? (n % 40 < 2 ? 1 << 5 : 0) : (hit ? 1 : 2);
      sim.tick_local(hit === 0 ? act : 0, hit === 1 ? act : 0);
    }
  }, [mode, hit]);
  for (const [name, mode, hit, text] of [['win', 'bot', 0, '승리'], ['lose', 'bot', 1, '패배'], ['draw', 'bot', 2, '무승부'], ['pair-win', 'pair', 1, '2P 승리']]) {
    await finish(mode, hit);
    await page.waitForFunction(() => !document.getElementById('end').hidden);
    const wins = await page.evaluate(() => __duel.snap.wins);
    check(`결과: ${text}`, await page.textContent('#outcome') === text && (await page.textContent('#score span')) === wins.join(' : ') && await page.isVisible('#learn') === (name === 'lose'), wins);
    await page.waitForTimeout(600);
    await shot(page, `result-${name}`);
    await page.evaluate(() => __duel.leave());
  }
  // paint-order를 모르는 브라우저에서 테두리가 글자를 덮지 않게 한다
  const css = await page.evaluate(async () => (await fetch('css/duel.css')).text());
  check('결과: 큰 글자의 테두리에 text-stroke를 쓰지 않는다', !/(-webkit-text-stroke|paint-order)\s*:/.test(css));
  // 경기 도중에 본 기술표나 VS의 그림이 결과 앞에 남지 않는다
  await page.evaluate(() => __duel.play('bot'));
  await page.waitForFunction(() => 180 - __duel.snap.left > 30);
  await page.keyboard.press('KeyA');
  await fighting(page);
  check('결과: VS가 끝나면 그 그림을 치운다', await page.evaluate(() => !document.querySelector('#poster .scene')));
  await page.keyboard.press('Escape');
  await page.click('#pause-moves');
  await page.waitForFunction(() => document.querySelector('#poster .scene'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  check('결과: 기술표를 닫으면 그 그림을 치운다', await page.evaluate(() => !document.querySelector('#poster .scene')));
  await page.evaluate(() => {
    window.late = [];
    const end = document.getElementById('end');
    new MutationObserver(() => end.hidden || late.length || late.push(__duel.poster.shown?.scene.name)).observe(end, { attributeFilter: ['hidden'] });
    const { sim } = __duel.game;
    for (let n = 0; n < 9000 && JSON.parse(sim.snapshot()).phase !== 'rest'; n++) sim.tick_local(0, 0);
  });
  await page.waitForFunction(() => __duel.snap.phase === 'rest');
  await page.waitForTimeout(300);
  check('시간 종료: 시계가 0이다', await page.textContent('#time') === '0' && /시간 종료/.test(await page.textContent('#banner')), await page.textContent('#time'));
  await page.evaluate(() => {
    const { sim } = __duel.game;
    for (let n = 0; n < 30_000 && JSON.parse(sim.snapshot()).phase !== 'done'; n++) sim.tick_local(0, 0);
  });
  await page.waitForFunction(() => !document.getElementById('end').hidden);
  check('결과: 그림이 준비된 다음에 열린다', await page.evaluate(() => late[0] === 'result'), await page.evaluate(() => late));
  await page.waitForTimeout(400);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => __duel.snap.phase === 'ready', null, { timeout: 2000 });
  check('결과: Space로도 고른다', true);
  await page.evaluate(() => __duel.leave());

  // 결정타의 두 색 장면에서 나가도 다음 경기에 남지 않는다
  await page.evaluate(() => __duel.play('pair'));
  await page.evaluate(() => {
    const { sim } = __duel.game;
    const real = sim.tick_local.bind(sim);
    for (let n = 0; n < 9000; n++) {
      const s = JSON.parse(sim.snapshot());
      const [a, b] = s.players;
      if (s.phase === 'fight' && b.hp <= 15 && !a.act) break;
      sim.tick_local(Math.abs(a.x - b.x) < 180 ? (n % 40 < 2 ? 1 << 5 : 0) : 2, 0);
    }
    sim.tick_local = () => real(Math.abs(__duel.snap.players[0].x - __duel.snap.players[1].x) < 180 ? (Date.now() % 600 < 60 ? 1 << 5 : 0) : 2, 0);
  });
  await page.waitForFunction(() => __duel.view.duo, null, { timeout: 15_000 });
  await page.evaluate(() => { __duel.leave(); __duel.play('bot'); });
  await page.waitForTimeout(200);
  check('결과: 결정타에서 나가도 다음 경기에 두 색이 남지 않는다', await page.evaluate(() => !__duel.view.duo && !document.body.classList.contains('duo')));
  await page.evaluate(() => __duel.leave());

  // 결과가 나온 바로 그때 누른다
  await page.evaluate(() => {
    new MutationObserver((_, seen) => {
      if (document.getElementById('end').hidden) return;
      seen.disconnect();
      dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter' }));
      document.getElementById('again').click();
    }).observe(document.getElementById('end'), { attributeFilter: ['hidden'] });
  });
  await finish('pair', 1);
  await page.waitForFunction(() => !document.getElementById('end').hidden);
  await page.waitForTimeout(400);
  check('결과: 나오자마자 누른 Enter와 클릭은 받지 않는다', (await snap(page)).phase === 'done');
  await page.keyboard.press('KeyK');
  await page.waitForFunction(() => __duel.snap.phase === 'ready', null, { timeout: 2000 });
  check('결과: 잠시 뒤에는 2P의 공격 키로도 고른다', true);
}

async function bot() {
  const page = await open();
  await shot(page, 'menu');
  await page.click('#go-bot');
  await fighting(page);
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(500);
  const { players } = await snap(page);
  check('봇: 걸어간다', players[0].x > 260, players[0].x);
  await page.keyboard.down('KeyA');
  await page.waitForFunction(() => __duel.snap.players.some((p) => p.hp < 100), null, { timeout: 20_000 });
  await shot(page, 'bot');
  await page.keyboard.up('KeyA');
  await page.waitForFunction(() => !document.getElementById('end').hidden, null, { timeout: 200_000 });
  check('봇: 경기가 끝나면 버튼이 나온다', await page.isVisible('#again') && /^(승리|패배|무승부)$/.test(await page.textContent('#outcome')) && !(await page.isVisible('#slots')), await page.textContent('#outcome'));
  await page.waitForTimeout(400); // 나오자마자 누른 키는 받지 않는다
  await shot(page, 'done');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => __duel.snap.phase === 'ready', null, { timeout: 5000 });
  check('봇: 한 판 더', true);
  await page.waitForFunction(() => __duel.snap.left < 150);
  await page.keyboard.press('KeyA'); // VS를 넘긴다
  await page.keyboard.press('Escape');
  const at = (await snap(page)).frame;
  await page.waitForTimeout(300);
  check('봇: Esc를 누르면 멈춘다', await page.isVisible('#paused') && !(await page.isVisible('#pause-note')) && (await snap(page)).frame === at);
  await shot(page, 'pause');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check('봇: 멈춘 채 기술과 조작을 본다', await page.isVisible('#move-list') && !(await page.isVisible('#paused')) && !(await page.isVisible('#hud')));
  const demo = () => page.evaluate(() => document.getElementById('demo-view').toDataURL());
  const before = await demo();
  await page.waitForTimeout(200);
  check('봇: 멈춘 동안에도 시범은 움직인다', before !== await demo());
  await shot(page, 'pause-moves');
  await page.keyboard.press('Escape');
  check('봇: 뒤로 가면 일시정지', await page.isVisible('#paused') && !(await page.isVisible('#moves')) && (await snap(page)).frame === at);
  await page.keyboard.press('Escape');
  await page.waitForFunction((f) => __duel.snap.frame > f + 10, at, { timeout: 3000 });
  check('봇: 계속하면 이어진다', !(await page.isVisible('#paused')) && await page.isVisible('#hud'));
  // 누른 채 멈췄다가 계속하면 이어서 걷고, 멈춘 동안 누른 막기도 이어진다
  await fighting(page);
  const held = () => page.evaluate(() => [...__duel.mine.held.keys()].sort().join());
  await page.keyboard.down('ArrowRight');
  await page.keyboard.press('Escape');
  const paused = await held();
  await page.keyboard.down('KeyD');
  await page.keyboard.press('Escape');
  check('봇: 누른 채 멈췄다 계속하면 이어진다', !paused && await held() === 'guard,right', [paused, await held()]);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('ArrowRight');
  check('봇: 이어진 키도 떼면 끝난다', !(await held()));
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check('봇: 창을 벗어나면 멈춘다', await page.isVisible('#paused'));
  await page.click('#quit');
  check('봇: 나가면 첫 화면', await page.isVisible('#home') && !(await page.isVisible('#hud')));
}

async function pair() {
  const page = await open();
  await page.click('#go-pair');
  await fighting(page);
  check('둘이: 두 사람의 키가 보인다', /1P.*F.*G.*R.*T.*Space.*2P.*K.*L.*I.*O.*J/.test((await page.textContent('#pair-keys')).replace(/\s/g, '')) && await page.isVisible('#pair-keys') && !(await overflow(page, ['#pair-keys .p0', '#pair-keys .p1'])).length);
  await page.keyboard.press('Escape');
  await page.click('#pause-moves');
  check('둘이: 일시정지의 기술표는 둘이 할 때의 키로 열린다', await page.getAttribute('#key-tabs [data-keys="pair"]', 'aria-pressed') === 'true' && /2PK/.test((await page.textContent('#move-list .keys')).replace(/\s/g, '')));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  for (const k of ['KeyD', 'ArrowLeft']) await page.keyboard.down(k);
  await page.waitForFunction(() => __duel.snap.players[1].x - __duel.snap.players[0].x < 190);
  for (const k of ['KeyD', 'ArrowLeft']) await page.keyboard.up(k);
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => __duel.snap.players[1].hp === 95, null, { timeout: 3000 });
  check('둘이: 왼쪽 사람이 때린다', true);
  await page.waitForTimeout(900);
  await page.evaluate(() => { const [a, b] = __duel.snap.players; window.gap = b.x - a.x; });
  await page.keyboard.down('ArrowLeft');
  await page.waitForFunction(() => __duel.snap.players[1].x - __duel.snap.players[0].x < 170);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.press('KeyL');
  await page.waitForTimeout(250);
  await shot(page, 'heavy');
  await page.waitForFunction(() => __duel.snap.players[0].hp === 80, null, { timeout: 3000 });
  check('둘이: 오른쪽 사람의 강공격', true);
  // 붙어서 1타와 2타, 그다음에는 막기
  const close = async () => {
    await page.waitForTimeout(900);
    await page.keyboard.down('ArrowLeft');
    await page.waitForFunction(() => Math.abs(__duel.snap.players[1].x - __duel.snap.players[0].x) < 180);
    await page.keyboard.up('ArrowLeft');
    await page.waitForTimeout(300);
  };
  await close();
  const hp = (await snap(page)).players[1].hp;
  await page.keyboard.press('KeyF');
  // 2타와 구르기는 받는 시간이 짧아(16프레임), 그때가 된 것을 본 그 프레임에 페이지 안에서 누른다
  await page.waitForFunction((v) => __duel.snap.players[1].hp === v - 5 && dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' })), hp, { timeout: 3000, polling: 'raf' });
  await page.evaluate(() => dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' })));
  await page.waitForFunction((v) => __duel.snap.players[1].hp === v - 14, hp, { timeout: 3000 });
  check('둘이: 맞은 것을 보고 2타', true);
  await shot(page, 'second');
  await page.waitForFunction(() => __duel.snap.down[1] > 10 && __duel.snap.down[1] < 32 && dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyO' })), null, { timeout: 3000, polling: 'raf' });
  const rolled = page.waitForFunction(() => __duel.view.cls.skills[__duel.snap.players[1].act?.skill]?.id === 'roll', null, { timeout: 3000, polling: 'raf' });
  await shot(page, 'down');
  await rolled;
  await page.waitForTimeout(60);
  await shot(page, 'roll');
  await page.evaluate(() => dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyO' })));
  check('둘이: 쓰러졌다 일어나며 구른다', true);
  await close();
  await page.keyboard.down('KeyI');
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => __duel.snap.pips[1] === 2, null, { timeout: 3000, polling: 'raf' });
  await page.waitForTimeout(60);
  await shot(page, 'block');
  const now = await snap(page);
  check('둘이: 누르고 있으면 막고 횟수가 준다', now.players[1].hp === hp - 14 && now.guarding[1], now.pips);
  await page.keyboard.up('KeyI');
}

/** 휴대전화를 세워 들어도 가로로 나오는지 */
async function turned() {
  for (const [width, height, locale] of [[390, 664, 'ko-KR'], [360, 640, 'en-US'], [320, 568, 'ja-JP']]) {
    const at = `${width}x${height}`;
    const context = await browser.newContext({ locale, viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await context.addInitScript(() => localStorage.setItem('duel.tutorial', '["string"]')); // 단계 고르기가 나오게
    await page.goto(`${url}duel.html#${'A'.repeat(100)}`);
    const frame = await (await page.waitForSelector('iframe')).contentFrame();
    await frame.waitForFunction(() => window.__duel);
    const size = () => frame.evaluate(() => [innerWidth, innerHeight]);
    // frame.tap은 돌린 틀 안을 누르지 못한다
    const tap = async (at) => {
      const r = await (await frame.$(at)).boundingBox();
      await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
      await page.waitForTimeout(100);
    };
    check(`가로 틀: 세워도 가로다 ${at}`, (await size()).join() === `${height},${width}`, await size());
    check(`가로 틀: 대전은 안에서만 돈다 ${at}`, page.frames().length === 2 && await page.evaluate(() => !window.__duel && getComputedStyle(document.documentElement).visibility === 'visible'));
    check(`가로 틀: 초대 코드가 안으로 전해지고 주소에서 지워진다 ${at}`, (await frame.inputValue('#peer-code')).length === 100 && !page.url().includes('#'), page.url());
    check(`가로 틀: 제목과 언어 ${at}`, await page.title() === await frame.title() && await page.evaluate(() => document.documentElement.lang) === locale.slice(0, 2), await page.title());
    await tap('#back');
    await page.waitForTimeout(600);
    await shot(page, `turned-home-${width}`);
    const ends = await frame.evaluate(() => [document.querySelector('#home h1').getBoundingClientRect().top, innerHeight - document.getElementById('to-boss').getBoundingClientRect().bottom]);
    check(`가로 틀: 첫 메뉴가 다 들어온다 ${at}`, ends.every((gap) => gap >= 0), ends);
    await page.evaluate(() => { location.hash = 'B'.repeat(100); });
    await frame.waitForFunction(() => document.getElementById('peer-code').value.startsWith('B') && !document.getElementById('online').hidden, null, { timeout: 3000 });
    await tap('#back');
    // 세워서도 눕혀서도 손가락으로 민다. 목록 위에서 밀어도 그 줄이 눌리지 않는다
    for (const upright of [true, false]) {
      await page.setViewportSize(upright ? { width, height } : { width: height, height: width });
      const cdp = await context.newCDPSession(page);
      for (const [id, box] of [['lessons', '.list'], ['moves', '#moves'], ['about', '#about']]) {
        await frame.evaluate((id) => document.getElementById(id === 'lessons' ? 'go-tutorial' : `go-${id}`).click(), id);
        await page.waitForTimeout(300);
        const top = () => frame.evaluate((box) => document.querySelector(box).scrollTop, box);
        await frame.evaluate((box) => { document.querySelector(box).scrollTop = 0; }, box);
        const at = (k) => (upright ? { x: width * 0.3 + k, y: height * 0.3 } : { x: height * 0.3, y: width * 0.7 - k });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] });
        for (let k = 10; k <= 100; k += 10) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(k)] });
          await page.waitForTimeout(16);
        }
        const during = await top();
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(500);
        const open = await frame.evaluate((id) => !document.getElementById(id).hidden && !__duel.game, id);
        check(`가로 틀: ${upright ? '세워서' : '눕혀서'} ${id}를 민다 ${width}x${height}`, during > 50 && during < 110 && await top() >= during && open, [during, await top(), open]);
        await frame.evaluate(() => document.getElementById('back').click());
      }
    }
    await page.setViewportSize({ width, height });
    await frame.evaluate(() => __duel.play('bot'));
    await frame.waitForFunction(() => __duel.snap?.phase === 'fight', null, { timeout: 30_000 });
    await shot(page, `turned-fight-${width}`);
    // 돌린 화면의 오른쪽은 손에 든 전화기의 아래쪽이다
    const pad = await (await frame.$('#pad')).boundingBox();
    const cdp = await context.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
    const [x, y] = [pad.x + pad.width / 2, pad.y + pad.height / 2];
    const held = () => frame.evaluate(() => [...__duel.mine.held.keys()].join());
    const got = [];
    for (const [dx, dy] of [[0, 45], [0, -45], [45, 0], [-45, 0]]) {
      await touch('touchStart', x + dx, y + dy);
      await page.waitForTimeout(60);
      got.push(await held());
      await touch('touchEnd');
    }
    check(`가로 틀: 방향 패드가 보이는 대로 움직인다 ${at}`, got.join() === 'right,left,up,down', got);
    const hit = await (await frame.$('.actions-pad .guard')).boundingBox();
    await touch('touchStart', hit.x + hit.width / 2, hit.y + hit.height / 2);
    await page.waitForTimeout(60);
    check(`가로 틀: 버튼 ${at}`, await held() === 'guard', await held());
    await touch('touchEnd');
    // 경기 중에 전화기를 눕힌다
    await page.setViewportSize({ width: height, height: width });
    await page.waitForTimeout(200);
    check(`가로 틀: 눕혀도 그대로 이어진다 ${at}`, (await size()).join() === `${height},${width}` && await frame.evaluate(() => Boolean(__duel.game)), await size());
    await shot(page, `turned-flat-${width}`);
    await frame.evaluate(() => __duel.leave());
    await frame.evaluate(() => document.getElementById('to-boss').click());
    await page.waitForURL((u) => !u.href.includes('duel.html'), { timeout: 5000 });
    check(`가로 틀: 보스전은 바깥 페이지에서 열린다 ${at}`, page.frames().length === 1, page.url());
    await context.close();
  }
  const page = await open();
  check('가로 틀: 컴퓨터에서는 쓰지 않는다', page.frames().length === 1);
  await page.context().close();
}

/** 기술과 조작에서 키 바꾸기 */
async function keys() {
  const page = await open();
  const label = (id, who = 0) => page.textContent(`#move-list kbd[data-key="${id}"][data-who="${who}"]`);
  const ask = (id, who = 0) => page.click(`#move-list kbd[data-key="${id}"][data-who="${who}"]`);
  await page.click('#go-moves');
  await ask('attack');
  check('키: 누르면 새 키를 묻는다', /기본공격에 쓸 키/.test(await page.textContent('#move-list .on small')) && await label('attack') === '?');
  await shot(page, 'keys-asking');
  await page.keyboard.press('Escape');
  check('키: Esc로 취소하면 그대로다', await label('attack') === 'A' && await page.isVisible('#moves'));
  await ask('attack');
  await page.keyboard.press('F5');
  check('키: 쓸 수 없는 키는 다시 묻는다', /쓸 수 없는/.test(await page.textContent('#move-list .on small')));
  await page.keyboard.press('KeyD');
  check('키: 쓰던 키를 고르면 서로 바뀐다', await label('attack') === 'D' && await label('guard') === 'A', [await label('attack'), await label('guard')]);
  await ask('heavy');
  await page.keyboard.press('Space');
  check('키: Space로 바꿔도 다른 것이 눌리지 않는다', await label('heavy') === 'Space' && await label('jump') === 'S' && !(await page.$('.asking')));
  const row = page.locator('#move-list [data-move="walk"]');
  await row.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('KeyZ');
  await page.keyboard.press('KeyX');
  check('키: 키보드로 이동 키 둘을 차례로 바꾼다', await label('left') === 'Z' && await label('right') === 'X');
  await page.click('#key-tabs [data-keys="pair"]');
  await ask('attack', 1);
  await page.keyboard.press('KeyF');
  check('키: 둘이 할 때는 두 사람 사이에서도 바뀐다', await label('attack', 1) === 'F' && await label('attack') === 'K');
  await page.reload();
  await page.waitForFunction(() => window.__duel);
  await page.evaluate(() => __duel.play('bot'));
  await page.waitForFunction(() => __duel.snap.phase === 'fight', null, { timeout: 30_000 });
  await page.keyboard.down('KeyD');
  await page.waitForFunction(() => __duel.snap.players[0].act, null, { timeout: 3000 });
  await page.keyboard.up('KeyD');
  check('키: 새로 열어도 남고 그 키로 공격한다', await page.evaluate(() => document.querySelector('.slot.attack kbd').textContent) === 'D');
  await page.keyboard.press('Escape');
  await page.click('#pause-moves');
  await page.click('#reset-keys');
  check('키: 경기 중에도 기본 키로 되돌린다', await label('attack') === 'A' && await page.evaluate(() => document.querySelector('.slot.attack kbd').textContent) === 'A');
  await page.click('#key-tabs [data-keys="pair"]');
  check('키: 둘이 쓰는 키는 따로 남는다', await label('attack', 1) === 'F');
  for (const [name, boss, want] of [
    ['이동만 따르고 공격은 따르지 않는다', { left: 'KeyQ', attack: 'KeyR', guard: 'KeyE' }, 'Q,A,S,D'],
    ['A로 움직이면 공격은 오른손에 둔다', { left: 'KeyA', right: 'KeyD' }, 'A,J,K,L'],
  ]) {
    await page.evaluate((keys) => { localStorage.clear(); localStorage.setItem('boss-sim.keys.basic', JSON.stringify(keys)); }, boss);
    await page.reload();
    await page.waitForFunction(() => window.__duel);
    await page.evaluate(() => document.getElementById('go-moves').click());
    const got = [];
    for (const id of ['left', 'attack', 'heavy', 'guard']) got.push(await label(id));
    check(`키: 보스전의 키에서 ${name}`, got.join() === want, got);
  }
  await page.context().close();
}

/** 예상 승률과 AI 소개 */
async function odds() {
  const page = await open();
  const text = () => page.evaluate(() => (document.getElementById('odds').hidden ? '' : document.getElementById('odds').innerText));
  const fighting = () => page.waitForFunction(() => __duel.snap?.phase === 'fight', null, { timeout: 30_000 });
  await page.click('#go-about');
  const link = await page.getAttribute('#about a', 'href');
  check('AI 소개: 설명과 GitHub 링크가 있다', await page.isVisible('#about table') && link.startsWith('https://github.com/'), link);
  await page.keyboard.press('Escape');
  for (const mode of ['watch', 'pair', 'bot']) {
    await page.evaluate((m) => __duel.play(m), mode);
    check(`승률 ${mode}: 50%에서 시작한다`, (await page.evaluate(() => __duel.game.sim.win_chance())) === 0.5);
    await fighting();
    await page.waitForFunction(() => Math.abs(__duel.snap.players[0].hp - __duel.snap.players[1].hp) >= 20 || __duel.game.mode === 'pair', null, { timeout: 30_000 });
    await page.waitForTimeout(700);
    const [a, b] = (await text()).match(/\d+/g).map(Number);
    check(`승률 ${mode}: 두 쪽을 더하면 100%다`, a + b === 100 && (mode === 'pair' || a !== 50), [a, b]);
  }
  await page.keyboard.press('Escape');
  await page.click('#odds-switch');
  await page.click('#resume');
  await page.waitForTimeout(200);
  check('승률: 끄면 사라지고 기억한다', await text() === '' && await page.evaluate(() => localStorage.getItem('duel.odds')) === 'off');
  await page.context().close();
  const bare = await open();
  await bare.route('**/duel_win.bin*', (r) => r.fulfill({ body: 'x' }));
  await bare.reload();
  await bare.waitForFunction(() => window.__duel);
  await bare.evaluate(() => __duel.play('pair'));
  await bare.waitForFunction(() => __duel.snap?.phase === 'fight', null, { timeout: 30_000 });
  check('승률: 파일을 쓸 수 없으면 승률 없이 싸운다', !(await bare.isVisible('#odds')));
  await bare.context().close();
}

/** 쉬움과 보통: 상대가 저마다의 봇이고, 가만히 있으면 둘 다 때리러 온다 */
async function levels() {
  for (const level of ['easy', 'normal', 'hard', 'expert']) {
    const page = await open();
    await page.evaluate((v) => localStorage.setItem('duel.level', v), level);
    await page.reload();
    await page.waitForFunction(() => window.__duel);
    await page.click('#go-bot');
    const used = await page.evaluate(() => {
      const { game } = __duel;
      const count = { local: 0, bot: 0 };
      for (const [name, key] of [['tick_local', 'local'], ['tick_play', 'bot']]) {
        const real = game.sim[name].bind(game.sim);
        game.sim[name] = (...args) => { count[key]++; real(...args); };
      }
      window.count = count;
      return game.spar?.constructor.name ?? 'bot';
    });
    await page.waitForFunction(() => __duel.snap.players[0].hp < 100, null, { timeout: 30_000 });
    const count = await page.evaluate(() => window.count);
    check(`봇 ${level}: 저마다의 봇이 먼저 때린다`, used === (level === 'easy' ? 'Spar' : 'bot') && (level === 'easy' ? count.local > 0 && !count.bot : count.bot > 0 && !count.local), [used, count]);
    await shot(page, `level-${level}`);
    await page.context().close();
  }
}

/** AI 관전: 끝까지 저절로 싸우고, 상대와 속도를 바꿀 수 있다 */
async function watch() {
  const page = await open();
  await page.hover('#go-watch');
  const first = await page.textContent('#foe');
  await page.keyboard.press('ArrowRight');
  const second = await page.textContent('#foe');
  await page.keyboard.press('ArrowLeft');
  check('관전: 좌우 키로 상대를 바꾼다', first === 'AI 대 봇' && second === 'AI 대 AI' && await page.textContent('#foe') === first, [first, second]);
  await page.click('#go-watch b');
  await page.waitForFunction(() => __duel.snap.phase === 'fight', null, { timeout: 30_000 });
  check('관전: 조작 칸 대신 속도와 최근 기술이 보인다', await page.isVisible('#watch') && !(await page.isVisible('#slots')));
  await page.click('[data-speed="4"]');
  await page.waitForFunction(() => document.querySelectorAll('#watch .p0 li').length && document.querySelectorAll('#watch .p1 li').length, null, { timeout: 30_000 });
  check('관전: 기술마다 이름과 그림이 있다', await page.evaluate(() => [...document.querySelectorAll('#watch li')].every((el) => el.textContent && !/undefined/.test(el.textContent))));
  await page.waitForFunction(() => !document.getElementById('end').hidden, null, { timeout: 90_000 });
  check('관전: 이긴 쪽의 이름이 나온다', /(AI|봇) 승리/.test(await page.textContent('#outcome')), await page.textContent('#outcome'));
  await page.waitForTimeout(400);
  await page.click('#again');
  await page.waitForFunction(() => __duel.game.mode === 'watch' && __duel.snap.phase !== 'done');
  check('관전: 한 판 더 본다', (await snap(page)).wins.join() === '0,0');
  await shot(page, 'watch');
  await page.context().close();
}

/** 정해 둔 버튼으로 네 가지 알림과 K.O.를 낸다. 시계를 기다리지 않게 틱을 몰아서 돌린다 */
async function calls() {
  const page = await open();
  await page.click('#go-pair');
  const seen = await page.evaluate(async () => {
    const [LEFT, RIGHT, ATTACK, HEAVY, GUARD] = [1, 2, 32, 64, 256];
    const { sim } = __duel.game;
    const real = sim.tick_local.bind(sim);
    let held = [0, 0];
    sim.tick_local = () => real(...held);
    const frame = () => new Promise(requestAnimationFrame);
    const until = async (ok) => { for (let n = 0; n < 1200 && !ok(__duel.snap); n++) await frame(); };
    const skill = (i) => __duel.view.cls.skills[__duel.snap.players[i].act?.skill]?.id;
    const gap = () => Math.abs(__duel.snap.players[1].x - __duel.snap.players[0].x);
    const texts = [];
    for (const [i, el] of document.querySelectorAll('.calls').entries()) {
      new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((b) => texts.push(`${i} ${b.textContent}`)))).observe(el, { childList: true });
    }
    const idle = async () => { held = [0, 0]; await until((s) => s.phase === 'fight' && s.players.every((p) => !p.act && !p.stun) && !s.down.some(Boolean)); };
    const close = async (i) => { await idle(); held[i] = i ? LEFT : RIGHT; await until(() => gap() < 160); await idle(); };
    await close(0);
    held = [ATTACK, 0];
    await until((s) => s.players[1].hp < 100);
    held = [0, 0];
    await frame();
    await frame();
    held = [ATTACK, 0];
    await until((s) => s.players[1].hp < 95);
    await close(0);
    held = [0, HEAVY];
    await until(() => skill(1) === 'heavy');
    held = [ATTACK, 0];
    await until((s) => s.players[1].hp < 86);
    await close(1);
    held = [GUARD, 0];
    await until((s) => s.guarding[0]);
    held = [GUARD, HEAVY];
    await until((s) => s.players[0].hp < 100);
    await idle();
    await until((s) => s.players[0].hurt_iframe === 0);
    // 강공격은 닿지 않고 기본공격은 닿는 거리에서, 서로 마주 보게 한다
    held = [0, RIGHT];
    await until(() => gap() > 236);
    await idle();
    held = [0, LEFT];
    await until(() => gap() < 232);
    await idle();
    held = [0, HEAVY];
    await until(() => skill(1) === 'heavy');
    held = [0, 0];
    await until((s) => s.players[1].act?.phase === 'recovery');
    held = [ATTACK, 0];
    await until((s) => s.players[1].hp < 81);
    held = [0, 0];
    await frame();
    await frame();
    return texts;
  });
  check('알림: 2연타, 끊기, 막기 뚫음, 반격이 맞힌 쪽에 한 번씩 뜬다', seen.join() === '0 2연타,0 끊기,1 막기 뚫음,0 반격', seen);
}

async function online() {
  const a = await open();
  await a.click('#go-online');
  await a.waitForFunction(() => document.getElementById('my-code').value);
  const code = await a.inputValue('#my-code');
  const b = await open({}, `#${code}`);
  await b.waitForFunction(() => !document.getElementById('connect').disabled);
  check('온라인: 초대 링크로 오면 코드가 들어 있고 주소에서는 지워진다', (await b.inputValue('#peer-code')) === code && !b.url().includes('#'));
  check('온라인: 초대받은 사람에게는 코드 넣는 칸이 없다', !(await b.isVisible('#peer-code')) && !(await b.isVisible('#copy-link')));
  await b.click('#connect');
  check('온라인: 내 코드를 보내지 않고 연결을 누르면 먼저 보내라고 한다', /먼저 1단계/.test(await b.textContent('#status')) && await b.isVisible('li.send.now'));
  await b.evaluate(() => document.getElementById('my-code').dispatchEvent(new Event('copy')));
  check('온라인: 보낸 단계에 체크 표시가 나온다', await b.isVisible('li.send.past .check') && await b.isVisible('li.join.now'));
  await b.evaluate(() => { document.getElementById('peer-code').value = 'A'.repeat(120); });
  await b.click('#connect');
  check('온라인: 초대 코드가 깨졌으면 고칠 칸이 나온다', await b.isVisible('#peer-code'));
  await b.fill('#peer-code', code);
  check('온라인: 코드를 고치면 오류가 지워진다', !(await b.textContent('#status')));
  await shot(b, 'online');
  await shot(a, 'online-host');
  check('온라인: 링크를 보내기 전에는 1단계', await a.isVisible('li.send.now') && !(await a.isVisible('#wait-code')));
  await a.evaluate(() => document.getElementById('my-code').dispatchEvent(new Event('copy')));
  check('온라인: 링크를 보내면 무엇을 기다리는지 적는다', await a.isVisible('li.paste.now #wait-code'));
  await a.fill('#peer-code', `이걸로 들어와 ${code}`);
  check('온라인: 내 코드를 넣으면 바로 알리고 2단계에 머문다', /내 코드입니다/.test(await a.textContent('#peer-note')) && await a.isDisabled('#connect') && await a.isVisible('li.paste.now'));
  await a.fill('#peer-code', '안녕');
  check('온라인: 코드가 아닌 글을 넣으면 알려 준다', /읽을 수 없/.test(await a.textContent('#peer-note')) && await a.isDisabled('#connect'));
  await a.fill('#peer-code', `${(await b.inputValue('#my-code')).slice(0, -4)}AAAA`);
  await a.click('#connect');
  check('온라인: 깨진 코드를 알려 준다', /읽을 수 없/.test(await a.textContent('#status')));
  await a.fill('#peer-code', await b.inputValue('#my-code'));
  await b.click('#connect');
  check('온라인: 기다릴 시간을 센다', /^(59|60)$/.test(await b.getAttribute('#status', 'data-left')));
  await b.waitForTimeout(4000); // 한쪽이 늦게 누른다
  await a.click('#connect');
  await Promise.all([fighting(a), fighting(b)]);
  check('온라인: 이어졌다', true);
  const seats = await Promise.all([a, b].map((p) => p.evaluate(() => __duel.game.me)));
  check('온라인: 자리가 서로 다르다', seats[0] !== seats[1], seats);
  // 먼 곳과 하는 것처럼 90~130ms 늦추고 조금 잃어버린다. 둘 다 이것저것 누른다
  for (const p of [a, b]) {
    await p.evaluate(() => {
      const { link } = __duel.game;
      const send = link.send.bind(link);
      link.send = (data) => Math.random() < 0.95 && setTimeout(() => send(data), 90 + Math.random() * 40);
    });
  }
  const keys = ['ArrowLeft', 'ArrowRight', 'Space', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft'];
  for (let n = 0; n < 120; n++) {
    const [p, k] = [n % 2 ? a : b, keys[(n * 7 + (n >> 2)) % keys.length]];
    await p.keyboard.down(k);
    await p.waitForTimeout(40);
    await p.keyboard.up(k);
  }
  await a.keyboard.press('Escape');
  const from = (await snap(a)).frame;
  await a.waitForTimeout(600);
  check('온라인: 메뉴를 열어도 멈추지 않는다', await a.isVisible('#pause-note') && await a.textContent('#pause-title') === '메뉴' && (await snap(a)).frame > from + 10);
  await a.keyboard.press('Escape');
  await shot(a, 'online-a');
  await shot(b, 'online-b');
  const now = await Promise.all([a, b].map((p) => p.evaluate(() => ({ over: __duel.game.over, frame: __duel.snap.frame, settled: __duel.snap.settled, hp: __duel.snap.players.map((q) => q.hp), rolled: [...__duel.game.sim.rollbacks()] }))));
  check('온라인: 어긋나지 않고 진행한다', now.every((s) => !s.over && s.frame > 300 && s.rolled[0] > 0 && s.rolled[1] <= 8) && Math.abs(now[0].frame - now[1].frame) < 20, now);
  await b.close();
  await a.waitForFunction(() => __duel.game.over && !document.getElementById('end').hidden, null, { timeout: 15_000 });
  check('온라인: 상대가 나가면 알려 준다', /끊겼/.test(await a.textContent('#note')) && await a.isVisible('#leave'));
}

/** 기술표의 시범: 기술마다 실제로 움직이고, 화면을 나가면 멈춘다 */
async function moves() {
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const calm = reducedMotion === 'reduce';
    const page = await open({ reducedMotion });
    await page.click('#go-moves');
    const sum = () => page.evaluate(() => document.getElementById('demo-view').toDataURL());
    const still = [];
    const seen = new Set();
    for (let i = 0; i < 8; i++) {
      if (i) await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(150);
      const before = await sum();
      await page.waitForTimeout(150);
      if ((before === await sum()) !== calm) still.push(i);
      seen.add(before);
      if (calm) await shot(page, `demo-${i}`);
    }
    check(`기술표: 시범 8개가 ${calm ? '멈춰 있다 (움직임 줄이기)' : '움직인다'}`, !still.length && (!calm || seen.size === 8), still);
    await page.click('#demo-play');
    const before = await sum();
    await page.waitForTimeout(200);
    check(`기술표: 버튼으로 ${calm ? '재생한다' : '멈춘다'}`, (before !== await sum()) === calm, await page.textContent('#demo-play'));
    await page.click('#key-tabs [data-keys="pair"]');
    check('기술표: 둘이 할 때의 키', /1PF2PK/.test((await page.textContent('#move-list .keys')).replace(/\s/g, '')));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const after = await sum();
    await page.waitForTimeout(150);
    check('기술표: 나가면 멈춘다', after === await sum() && await page.isVisible('#home'));
    await page.click('#go-moves');
    await page.waitForTimeout(100);
    check('기술표: 다시 열면 시범이 나온다', after !== await sum());
    await page.context().close();
  }
}

/** 튜토리얼: 실제 키로 1단계를 넘기고, 멈춤을 풀고, 일시정지의 줄과 건너뛰기로 끝까지 간다 */
async function lesson() {
  const page = await open();
  const now = () => page.evaluate(() => ({ id: __duel.course.now?.id, count: __duel.course.lesson?.count, frozen: __duel.course.lesson?.frozen, t: __duel.course.lesson?.m.t }));
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#paused button')].filter((el) => !el.hidden).map((el) => el.id).join());
  const title = page.waitForFunction(() => !document.getElementById('card').hidden, null, { polling: 'raf' });
  await page.click('#go-tutorial');
  await title;
  check('튜토리얼: 처음이면 바로 1단계이고 VS가 없다', (await now()).id === 'string' && !(await page.isVisible('#versus')) && !(await page.isVisible('.clock')));
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => document.getElementById('card').hidden, null, { timeout: 500 });
  check('튜토리얼: 아무 키나 누르면 제목이 사라진다', true);
  for (let n = 1; n <= 2; n++) {
    await page.keyboard.down('ArrowRight');
    await page.waitForFunction(() => __duel.snap.players[1].x - __duel.snap.players[0].x < 205, null, { polling: 'raf' });
    await page.keyboard.up('ArrowRight');
    await page.keyboard.press('KeyA');
    // 2타를 받는 시간은 짧아 그때가 된 프레임에 페이지 안에서 누른다
    await page.waitForFunction(() => __duel.snap.chain[0] && __duel.snap.players[1].hp < 100 && dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' })), null, { timeout: 3000, polling: 'raf' });
    await page.evaluate(() => dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA' })));
    await page.waitForFunction((v) => __duel.course.lesson.count === v, n, { timeout: 3000 });
    if (n === 1) {
      const seen = await page.evaluate(() => [document.getElementById('lesson').dataset.tone, document.querySelector('.say').textContent, document.querySelectorAll('.cells .on').length]);
      check('튜토리얼: 해내면 띠의 색과 글, 칸이 바뀐다', seen.join() === 'good,쓰러뜨렸습니다.,1', seen);
      await page.waitForFunction(() => !__duel.course.lesson.end);
    }
  }
  await page.waitForFunction(() => __duel.course.now.id === 'guard', null, { timeout: 5000 });
  check('튜토리얼: 1단계를 해내면 기록하고 2단계로 간다', await page.evaluate(() => localStorage.getItem('duel.tutorial')) === '["string"]');
  await page.keyboard.press('KeyZ');
  await page.waitForFunction(() => __duel.course.lesson.frozen, null, { timeout: 10_000 });
  await page.keyboard.press('KeyA');
  const held = await now();
  await page.waitForTimeout(200);
  check('튜토리얼: 멈추면 다른 키로는 풀리지 않는다', (await now()).t === held.t && /^D/.test(await page.textContent('#press')) && await page.isVisible('#slots .guard[data-hint]'));
  await shot(page, 'lesson-frozen');
  await page.keyboard.press('Escape');
  check('튜토리얼: 멈춘 동안에도 일시정지를 연다', await rows() === 'resume,lesson-again,lesson-back,lesson-list,quit' && !(await page.isVisible('#press')), await rows());
  await shot(page, 'lesson-pause');
  await page.keyboard.press('Escape');
  await page.keyboard.down('KeyD');
  await page.waitForFunction(() => __duel.course.lesson.count === 1, null, { timeout: 4000 });
  await page.keyboard.up('KeyD');
  check('튜토리얼: 알려 준 키로 풀고 막는다', true);
  await page.keyboard.press('Escape');
  await page.click('#lesson-again');
  check('튜토리얼: 다시 하기는 지금 장면을 새로 연다', (await now()).t < 60 && (await now()).count === 1 && !(await page.isVisible('#paused')), await now());
  await page.keyboard.press('Escape');
  await page.click('#lesson-back');
  check('튜토리얼: 이전 단계', (await now()).id === 'string' && !(await page.isVisible('#paused')));
  await page.keyboard.press('Escape');
  check('튜토리얼: 1단계에는 이전 단계가 없다', !(await rows()).includes('lesson-back'));
  await page.keyboard.press('Escape');
  await page.click('#skip');
  await page.keyboard.press('Space');
  await page.waitForTimeout(100);
  check('튜토리얼: 건너뛴 뒤의 Space는 버튼을 다시 누르지 않는다', (await now()).id === 'guard', await now());
  await page.waitForFunction(() => __duel.course.lesson.frozen, null, { timeout: 10_000 });
  const order = [];
  for (let i = 0; i < 6; i++) {
    await page.click('#skip');
    order.push((await now()).id);
    if (order.at(-1) !== 'wake') continue;
    await page.keyboard.press('KeyZ');
    await page.waitForFunction(() => __duel.course.lesson.frozen, null, { timeout: 10_000 });
    await page.waitForTimeout(100);
    const lit = await page.evaluate(() => [...document.querySelectorAll('#slots .usable, #slots .chain')].map((el) => el.dataset.id).join());
    check('튜토리얼: 쓰러져 멈추면 누를 칸만 켜진다', lit === 'guard', lit);
    await shot(page, 'lesson-wake');
  }
  check('튜토리얼: 멈춘 동안에도 건너뛰고, 차례대로 간다', order.join() === 'punish,break,stop,wake,leap,spar', order);
  await page.keyboard.press('KeyZ');
  await page.waitForFunction(() => document.getElementById('card').hidden);
  check('튜토리얼: 한 라운드에서는 시계와 라운드가 보이고 띠는 없다', await page.isVisible('.clock') && await page.isVisible('.wins') && !(await page.isVisible('#lesson')) && !(await page.isVisible('#versus')));
  await page.click('#skip');
  check('튜토리얼: 끝 화면', await page.isVisible('#taught') && !(await page.isVisible('#hud')) && !(await page.isVisible('#skip')) && await page.evaluate(() => document.querySelector('#taught .on').id) === 'taught-bot');
  await page.waitForTimeout(700);
  await shot(page, 'lesson-taught');
  await page.click('#taught-more');
  check('튜토리얼: 더 배우기는 그 첫 단계를 골라 둔다', await page.evaluate(() => document.querySelector('#lessons .on').dataset.lesson) === 'confirm');
  await page.keyboard.press('Enter');
  check('튜토리얼: Enter로 단계를 연다', (await now()).id === 'confirm');
  await page.keyboard.press('Escape');
  await page.click('#quit');
  check('튜토리얼: 나가면 첫 화면', await page.isVisible('#home') && await page.evaluate(() => !__duel.game && !__duel.course.lesson && !document.querySelector('[data-hint]')));
  await page.reload();
  await page.waitForFunction(() => window.__duel);
  await page.click('#go-tutorial');
  const passed = await page.evaluate(() => [...document.querySelectorAll('.passed')].map((el) => !el.hidden).join());
  check('튜토리얼: 기록이 남아 단계 고르기가 나온다', await page.isVisible('#lessons') && passed === ['true', ...Array(12).fill('false')].join() && await page.evaluate(() => document.querySelector('#lessons .on').dataset.lesson) === 'guard', passed);
  await shot(page, 'lesson-list');
  await page.evaluate(() => document.getElementById('taught-bot').click());
  check('튜토리얼: 끝 화면의 봇은 쉬움', await page.evaluate(() => __duel.game.mode === 'bot' && Boolean(__duel.game.spar)));

  // 바꾼 키와 손가락으로도 멈춤을 푼다
  for (const [name, options, free] of [
    ['바꾼 키', {}, (p) => p.keyboard.press('KeyG')],
    ['손가락', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, (p) => p.tap('.actions-pad .guard')],
  ]) {
    const p = await open(options);
    await p.evaluate(() => localStorage.setItem('duel.keys', JSON.stringify([{ ...__duel.mine.keys, guard: 'KeyG' }])));
    await p.reload();
    await p.waitForFunction(() => window.__duel);
    await p.click('#go-tutorial');
    await p.click('#skip');
    await p.waitForFunction(() => __duel.course.lesson.frozen, null, { timeout: 15_000 });
    const shown = await p.evaluate(() => [getComputedStyle(document.querySelector('.cap kbd')).display !== 'none', document.querySelector('.cap kbd').textContent]);
    await free(p);
    await p.waitForFunction(() => !__duel.course.lesson.frozen, null, { timeout: 2000 });
    check(`튜토리얼: 멈춤을 푼다 (${name})`, shown.join() === (name === '손가락' ? 'false,G' : 'true,G'), shown);
    await p.context().close();
  }
}

/** 튜토리얼의 모든 글이 세 언어와 다섯 크기에서 다른 것과 겹치거나 넘치지 않는지 */
async function bands() {
  for (const lang of ['ko', 'en', 'ja']) {
    for (const [width, height] of [[1280, 720], [1920, 1080], [390, 844], [844, 390], [320, 568], [568, 320]]) {
      const small = Math.min(width, height) < 600;
      const page = await open({ locale: lang, viewport: { width, height }, hasTouch: small, isMobile: small });
      const bad = await page.evaluate(async () => {
        const { LESSONS, MORE } = await import('./game/duel-tutorial.js');
        const { t } = await import('./i18n/lang.js');
        const code = await (await fetch('game/duel-tutorial.js')).text();
        const texts = [...code.matchAll(/\bt\('([^']+)'\)/g)].map(([, text]) => t(text));
        const { course, view, mine } = __duel;
        const $ = (q) => document.querySelector(q);
        const out = new Set();
        const people = () => course.lesson.snap.players.map((p, i) => {
          const { x, y } = view.spot(p);
          const box = view.canvas.getBoundingClientRect();
          const k = view.k / view.dpr;
          return [i ? '상대' : '나', { left: box.left + x - 16 * k, right: box.left + x + 16 * k, top: box.top + y - 42 * k, bottom: box.top + y + 34 * k }];
        });
        const clear = (name, el, others) => {
          const a = el.getBoundingClientRect();
          if (a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight) out.add(`${name} 화면 밖`);
          for (const [other, b] of others) if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.add(`${name}와 ${other} 겹침`);
        };
        const boxes = (...list) => list.flatMap((q) => [...document.querySelectorAll(q)].filter((el) => el.offsetParent || getComputedStyle(el).position === 'fixed').map((el) => [q, el.getBoundingClientRect()])).filter(([, r]) => r.width);
        course.start(LESSONS[0]);
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); // 버튼의 자리를 잰 뒤의 카메라로 본다
        for (const now of [...LESSONS, ...MORE].filter((l) => !l.spar)) {
          course.start(now);
          course.hurry();
          view.drawDuel(course.lesson.snap);
          course.draw(course.lesson.snap, 1000);
          const fixed = boxes('.side .bar', '.side .pips', '.side .frame', '#pause', '#skip', '.actions-pad .slot', '#slots .slot', '#pad');
          clear(`${now.id} 이름표`, $('.step'), fixed);
          for (const text of texts) {
            $('.say').textContent = text;
            clear(`${now.id} 띠 "${text}"`, $('.board'), [...fixed, ...people()]);
            for (const el of document.querySelectorAll('.say, .ask, .step')) if (el.scrollWidth > el.clientWidth + 1) out.add(`${now.id} ${el.className} 잘림 "${text}"`);
          }
        }
        // 한 라운드에서는 라운드 표시도 가리지 않는다
        course.start(LESSONS.at(-1));
        course.hurry();
        course.draw(course.lesson.snap, 1000);
        clear('건너뛰기', $('#skip'), boxes('.side .bar', '.side .pips', '.side .wins', '#pause', '.actions-pad .slot'));
        // 막기를 누른 채 멈추는 장면이 가장 좁다. 떼기 전과 뗀 뒤를 모두 본다
        for (const id of ['punish', 'duck', 'stop', 'wake', 'hop']) {
          course.start([...LESSONS, ...MORE].find((l) => l.id === id));
          course.hurry();
          const { lesson } = course;
          for (let i = 0; i < 2000 && !lesson.frozen; i++) lesson.tick(id === 'punish' && lesson.snap.players[1].x - lesson.snap.players[0].x < 290 ? 256 : 0);
          if (!lesson.frozen) out.add(`${id} 멈추지 않음`);
          for (const held of id === 'punish' ? [256, 0] : [0]) {
            course.buttons = held;
            for (let i = 0; i < 90; i++) view.drawDuel(lesson.snap);
            course.draw(lesson.snap, 1000);
            clear(`${id} 누를 키`, $('#press'), [...boxes('#lesson', '#pause', '#skip', '.actions-pad .slot', '#pad'), ...people()]);
          }
        }
        mine.clear();
        return [...out];
      });
      check(`튜토리얼 ${lang} ${width}x${height}: 글이 넘치거나 겹치지 않는다`, !bad.length, bad.slice(0, 6));
      await page.context().close();
    }
  }
}

/** 시작, 라운드, 승패 글자가 세 언어와 다섯 크기에서 띠 안에 드는지 */
async function banners() {
  for (const lang of ['ko', 'en', 'ja']) {
    for (const [width, height] of [[1280, 720], [1920, 1080], [390, 844], [844, 390], [320, 568], [568, 320]]) {
      const small = Math.min(width, height) < 600;
      const page = await open({ locale: lang, viewport: { width, height }, hasTouch: small, isMobile: small, reducedMotion: 'reduce' });
      const bad = await page.evaluate(async () => {
        const { t } = await import('./i18n/lang.js');
        await document.fonts.ready;
        document.body.classList.add('playing');
        const box = document.getElementById('banner');
        box.hidden = false;
        const out = [];
        for (const [kind, text] of [['start', t('시작!')], ['round', t('{0}라운드', 2)], ['round', t('마지막 라운드')], ['round', t('준비')], ['over', t('시간 종료')], ['won w0', t('승리')], ['won w1', t('패배')], ['won w1', t('{0} 승리', '2P')], ['ko', 'K.O.']]) {
          box.className = kind;
          box.innerHTML = '<b></b>';
          box.firstChild.textContent = text;
          box.firstChild.style.animation = 'none';
          await document.fonts.load(getComputedStyle(box.firstChild).font, text);
          const [a, b] = [box.firstChild.getBoundingClientRect(), box.getBoundingClientRect()];
          if (a.left < b.left || a.right > b.right) out.push(`${text} ${Math.round(a.left)}~${Math.round(a.right)}`);
        }
        return out;
      });
      check(`글자 ${lang} ${width}x${height}: 화면 안에 든다`, !bad.length, bad);
      await page.context().close();
    }
  }
}

async function touch() {
  for (const [name, width, height] of [['세움', 390, 844], ['작게 세움', 320, 568], ['눕힘', 844, 390], ['좁게 눕힘', 667, 375], ['작게 눕힘', 568, 320]]) {
    const page = await open({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await shot(page, `touch-menu-${width}`);
    await page.click('#go-bot');
    await fighting(page);
    const bad = await overflow(page, ['.right .frame', '.right .bar', '.right .pips', '.right .wins', '.right .name', '#pause', '#pad', '.actions-pad .attack', '.actions-pad .jump', '.actions-pad .heavy', '.actions-pad .guard', '.actions-pad .dash']);
    check(`손가락 ${name}: 버튼이 겹치거나 넘치지 않는다`, !bad.length, bad);
    await page.evaluate(() => __duel.mine.press('left', 'test'));
    await page.waitForTimeout(1500);
    const over = await page.evaluate(() => {
      __duel.mine.release('left', 'test');
      const s = document.getElementById('stage').getBoundingClientRect();
      const { view } = __duel;
      const k = view.k / view.dpr;
      const buttons = [...document.querySelectorAll('#pad, .actions-pad .slot')].map((el) => el.getBoundingClientRect());
      const hid = __duel.snap.players.some((p) => {
        const { x, y } = view.spot(p);
        return buttons.some((b) => b.left < s.left + x + 12 * k && s.left + x - 12 * k < b.right && b.top < s.top + y + 30 * k && b.bottom > s.top + y - 30 * k);
      });
      const wide = innerWidth > innerHeight;
      return { under: !hid, full: !wide || (s.width === innerWidth && s.height === innerHeight), scale: +k.toFixed(2) };
    });
    check(`손가락 ${name}: 벽까지 가도 버튼이 캐릭터를 가리지 않고, 눕히면 전투가 화면을 채운다`, over.under && over.full, over);
    const view = await page.evaluate(() => {
      const { view: v, snap: s } = __duel;
      const size = document.getElementById('pause').getBoundingClientRect();
      const names = [...document.querySelectorAll('.side .name')].every((el) => el.scrollWidth <= el.clientWidth + 1 && parseFloat(getComputedStyle(el).fontSize) >= 16);
      return { names, seen: s.players.every((p) => p.x - 20 >= v.left && p.x + 20 <= v.right), pause: Math.min(size.width, size.height) };
    });
    check(`손가락 ${name}: 두 사람이 보이고 이름이 잘리지 않는다`, view.names && view.seen && view.pause >= 44, view);
    await page.tap('.actions-pad .jump');
    await page.waitForFunction(() => !__duel.snap.players[0].grounded, null, { timeout: 2000 }).catch(() => {});
    check(`손가락 ${name}: 점프 버튼`, !(await snap(page)).players[0].grounded);
    await shot(page, `touch-${width}`);
  }
}

const SIZES = [[1280, 720], [1920, 1080], [390, 844], [320, 568], [844, 390], [667, 375], [568, 320]];
/** 메뉴의 화면마다 글이 넘치거나 남은 한글이 없는지, 뒤의 장면이 그려지는지 */
async function menus(lang) {
  for (const [width, height] of SIZES) {
    const small = Math.min(width, height) < 600;
    const page = await open({ locale: lang, viewport: { width, height }, hasTouch: small, isMobile: small });
    const name = `메뉴 ${lang} ${width}x${height}`;
    const bad = [];
    await page.addStyleTag({ content: '.slabs > ::after { display: none !important; }' }); // 지나가는 빛은 글의 폭이 아니다
    const look = async (view) => {
      await page.waitForTimeout(120);
      bad.push(...await page.evaluate(([view, lang]) => {
        const out = [];
        const menu = document.getElementById('menu');
        const panel = document.getElementById(view);
        if (panel.scrollWidth > panel.clientWidth + 1) out.push(`${view} 가로 넘침`);
        for (const el of menu.querySelectorAll('button, a, h1, h2, h3, p, kbd, textarea')) {
          const r = el.getBoundingClientRect();
          if (r.width && (r.left < -1 || r.right > innerWidth + 1)) out.push(`${view} ${el.id || el.textContent} 밖`);
          if (r.width && el.tagName !== 'TEXTAREA' && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') out.push(`${view} ${el.id || el.textContent} 잘림`);
        }
        for (const el of panel.querySelectorAll('.slabs b')) if (view === 'lessons' && el.scrollWidth > el.clientWidth + 1) out.push(`${view} ${el.textContent} 이름 넘침`);
        if (lang !== 'ko' && /[가-힣]/.test(menu.innerText.replace('한국어', ''))) out.push(`${view} 한글이 남음`);
        return out;
      }, [view, lang]));
      await shot(page, `menu-${lang}-${width}-${view}`);
    };
    await look('home');
    // 사선으로 잘리는 띠의 오른쪽 끝까지 글자가 드는지
    const cut = () => page.evaluate(() => [...document.querySelectorAll('#paused .slabs > *')].filter((el) => el.offsetParent !== null).flatMap((el) => {
      const range = document.createRange();
      range.selectNodeContents(el.querySelector('b'));
      const [a, b] = [range.getBoundingClientRect(), el.getBoundingClientRect()];
      return a.right > b.right - b.height * 0.2126 ? [`일시정지 ${el.textContent} 잘림`] : [];
    }));
    await page.evaluate(() => __duel.play('bot'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    bad.push(...await cut());
    await page.evaluate(() => __duel.leave());
    if (height >= 700 && await page.evaluate(() => document.getElementById('home').scrollHeight > document.getElementById('home').clientHeight + 1)) bad.push('첫 메뉴 스크롤');
    const colors = await page.evaluate(() => {
      const c = document.getElementById('game');
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      const seen = new Set();
      for (let i = 0; i < data.length; i += 4 * 997) seen.add(`${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`);
      return seen.size;
    });
    if (colors < 20) bad.push(`장면이 비었다 ${colors}`);
    await page.click('#go-about');
    await look('about');
    await page.keyboard.press('Escape');
    await page.click('#go-moves');
    await look('moves');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      __duel.course.done.add('string').add('confirm');
    });
    await page.click('#go-tutorial');
    await look('lessons');
    await page.keyboard.press('Escape');
    await page.evaluate(() => __duel.course.on.end());
    await look('taught');
    await page.keyboard.press('Escape');
    await page.click('#go-online');
    await look('online');
    await page.evaluate(() => document.getElementById('my-code').dispatchEvent(new Event('copy')));
    await page.fill('#peer-code', 'A'.repeat(120));
    await look('online');
    await page.click('#back');
    await page.click('#go-online');
    if (await page.inputValue('#peer-code')) bad.push('예전 코드가 남았다');
    check(name, !bad.length, bad);
    await page.context().close();
  }
}

const only = process.argv[4]?.split(',');
const all = { home, banners, results, levels, odds, keys, turned, watch, bot, pair, calls, online, moves, lesson, bands, touch, ko: () => menus('ko'), en: () => menus('en'), ja: () => menus('ja') };
await Promise.all(Object.entries(all).filter(([name]) => !only || only.includes(name)).map(([name, run]) => run().catch((e) => check(name, false, e.message.split('\n')[0]))));
check('오류가 없다', !errors.length, errors);
await browser.close();
process.exit(failed ? 1 : 0);
