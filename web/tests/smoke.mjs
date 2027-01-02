// 실제 페이지를 헤드리스 브라우저로 조작해 보는 점검. 뷰어 실행에는 필요 없는 선택 개발 도구다.
//
// 준비:  아무 폴더에서 `npm install playwright && npx playwright install chromium`
//        scripts/build_web.sh 실행 후 python3 scripts/serve_web.py 8000
// 실행:  (playwright를 설치한 폴더에서)
//        node <저장소>/web/tests/smoke.mjs http://127.0.0.1:8000/ [스크린샷 폴더] [점검 이름,...]
//        이름은 아래 함수 이름이고, 주지 않으면 전부 한다.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// 저장소에 node_modules를 두지 않으려고 실행한 폴더에서 찾는다.
const { chromium } = createRequire(join(process.cwd(), 'smoke.cjs'))('playwright');

const [url, shots, only] = process.argv.slice(2);
if (!url) {
  console.error('사용법: node smoke.mjs <페이지 주소> [스크린샷 폴더]');
  process.exit(2);
}
if (shots) mkdirSync(shots, { recursive: true });

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, typeof detail === 'string' ? detail : JSON.stringify(detail));
}

const browser = await chromium.launch();
/** 점검은 대부분 하드의 규칙을 본다. 난이도를 고른 적이 없으면 하드로 연다. 처음 온 사람의 화면은 `tutorial`에서 본다. */
const asHard = () => {
  try {
    if (localStorage.getItem('level') === null) localStorage.setItem('level', 'hard');
  } catch { /* 저장소가 없는 빈 문서 */ }
};
const [plainPage, plainContext] = [browser.newPage.bind(browser), browser.newContext.bind(browser)];
browser.newPage = async (options) => { const p = await plainPage(options); await p.addInitScript(asHard); return p; };
browser.newContext = async (options) => { const c = await plainContext(options); await c.addInitScript(asHard); return c; };
const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
page.on('requestfailed', (r) => {
  // 받는 중에 시험이 페이지를 새로 열면 끊긴다. 파일이 없거나 연결이 안 되는 것은 다른 오류로 나온다
  if (r.failure()?.errorText !== 'net::ERR_ABORTED') errors.push(`${r.url()} ${r.failure()?.errorText}`);
});

const key = page.keyboard;
const snap = () => page.evaluate(() => __viewer.state.snap);
const step = (n) => page.evaluate((k) => { __viewer.step(k); return __viewer.state.snap; }, n);
const shot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
const wait = (ms) => page.waitForTimeout(ms);
const skillIndex = (id) => page.evaluate((s) => window.classDef.skills.findIndex((x) => x.id === s), id);

/** 새 전투. 일시정지 상태에서 step으로만 진행하므로 결과가 항상 같다. */
async function fresh(seed = 7, warmup = 2) {
  await page.evaluate((s) => __viewer.reset(s), seed);
  return step(warmup);
}

/** 가만히 있어도 처음 5초 동안 보스에게 맞지 않는 시드로 시작한다. 조작만 볼 때 쓴다. */
async function calm() {
  const seed = await page.evaluate(() => {
    for (let s = 1; s < 60; s++) {
      __viewer.reset(s);
      let quiet = true;
      for (let i = 0; i < 300 && quiet; i++) {
        __viewer.step(1);
        const { player } = __viewer.state.snap;
        quiet = player.hp === 1 && player.stun === 0;
      }
      if (quiet) return s;
    }
    return null;
  });
  if (seed === null) throw new Error('조용한 시드를 찾지 못함');
  return fresh(seed);
}

/** 봇 전투에서 조건이 처음 맞는 순간까지 진행한다. 그런 시드를 돌려주고, 없으면 null. */
async function botUntil(condition, seeds = [1, 2, 3, 4, 5, 6, 7, 8]) {
  await page.click('#mode-bot');
  return page.evaluate(({ seeds, source }) => {
    const test = new Function('s', `return ${source}`);
    const { sim } = __viewer;
    for (const seed of seeds) {
      // 그리지 않고 프레임을 찾은 뒤, 같은 전투를 화면에서 그 프레임까지 돌린다
      sim.reset(seed);
      let s;
      do {
        sim.tick_policy();
        s = JSON.parse(sim.snapshot());
      } while (s.outcome === 'running' && !test(s));
      if (s.outcome !== 'running') continue;
      __viewer.reset(seed);
      // 효과가 실제 플레이처럼 보이게 마지막 1초는 매 프레임 그린다
      __viewer.step(Math.max(0, s.frame - 60));
      while (__viewer.state.snap.frame < s.frame) __viewer.step(1);
      return seed;
    }
    return null;
  }, { seeds, source: condition });
}

async function loading(job = 'adele') {
  await page.goto(`${url}${url.includes('?') ? '&' : '?'}seed=7`);
  await page.waitForFunction('window.__viewer', null, { timeout: 10000 });
  await page.click(`#jobs button[value="${job}"]`);
  await page.evaluate(() => {
    window.classDef = JSON.parse(__viewer.sim.class_json());
    window.bossDef = JSON.parse(__viewer.sim.boss_json());
    // 코어로 전달된 입력을 기록한다
    window.sent = [];
    const { sim } = __viewer;
    const tick = sim.tick.bind(sim);
    sim.tick = (...input) => { sent.push(input); tick(...input); };
  });
  await wait(200);
  check('시작 전에는 멈춰 있다', (await snap()).frame === 0);
  await shot(`ready_${job}`);
}

async function readyKeys() {
  const row = (text) => page.locator('#settings .key-row', { hasText: text }).locator('button');
  await page.click('#keys summary');
  const keyOf = (id) => page.evaluate((k) => JSON.parse(localStorage.getItem('boss-sim.keys.2'))?.[k], id);
  await row('왼쪽 이동').click();
  await key.press('j');
  check('시작 화면에서 키를 바꾼다', await keyOf('left') === 'KeyJ' && await row('왼쪽 이동').textContent() === 'J');
  await row('왼쪽 이동').click();
  await key.press('d');
  check('쓰던 키를 고르면 서로 바뀐다', await keyOf('left') === 'KeyD' && await keyOf('bloom') === 'KeyJ');
  await row('엎드리기').click();
  await key.press('ControlLeft');
  await row('제단 해제').click();
  await key.press('AltLeft');
  check('Ctrl과 Alt도 지정할 수 있다', await keyOf('down') === 'ControlLeft' && await keyOf('interact') === 'AltLeft' && await row('엎드리기').textContent() === 'Ctrl');
  await key.press('Enter');
  await key.press('p');
  await fresh();
  await key.down('ControlLeft');
  const ducked = (await step(3)).player;
  await key.up('ControlLeft');
  check('Ctrl을 지정하면 그 동작을 한다', ducked.crouching && !ducked.act);
  await loading();
  await page.click('#keys summary');
  await row('왼쪽 이동').click();
  await key.press('Escape');
  await row('왼쪽 이동').click();
  await page.click('#settings h2'); // 다른 곳을 누르면 취소
  await key.press('k');
  check('취소하면 그대로이고 전투도 시작되지 않는다', await keyOf('left') === 'KeyD' && !await page.evaluate(() => __viewer.state.started));
  await shot('ready_keys');
  await loading();
  await page.click('#keys summary');
  check('새로고침해도 키가 남는다', await row('왼쪽 이동').textContent() === 'D');
  await page.click('#settings .keys-reset');
  const mults = () => page.evaluate(() => [__viewer.sim.damage_mult(), document.getElementById('mult').value].join());
  await page.click('#mult-presets button[value="1.5"]');
  check('시작 화면에서 배율 버튼', await mults() === '1.5,1.5', await mults());
  await page.fill('#mult', '2.3');
  await key.press('Enter');
  check('시작 화면에서 배율 직접 입력', await mults() === '2.3,2.3' && !await page.evaluate(() => __viewer.state.started), await mults());
  await page.fill('#mult', '-3');
  await key.press('Enter');
  check('잘못된 배율은 되돌림', await mults() === '2.3,2.3', await mults());
  await page.click('#mult-presets button[value="1"]');
  const cut = () => page.evaluate(() => {
    const i = classDef.skills.findIndex((s) => s.id === 'storm');
    return [document.getElementById('cut-percent').value, document.getElementById('cut-seconds').value, __viewer.sim.full_cooldowns()[i] / 60].join();
  });
  check('쿨감 기본값', await cut() === '6,5,51.4', await cut());
  await page.click('#cut-presets button[value="5,2"]');
  check('쿨감 버튼', await cut() === '5,2,55', await cut());
  await page.fill('#cut-seconds', '0');
  await key.press('Enter');
  check('쿨감 직접 입력', await cut() === '5,0,57', await cut());
  await page.fill('#cut-percent', '99');
  await key.press('Enter');
  check('범위를 벗어난 쿨감은 되돌림', await cut() === '5,0,57', await cut());
  await loading();
  check('쿨감 설정이 남는다', await cut() === '5,0,57', await cut());
  await page.click('#cut-presets button[value="6,5"]');
  check('기본값으로 되돌린다', await keyOf('left') === 'ArrowLeft' && await row('왼쪽 이동').textContent() === '←');
}

async function realTime() {
  await key.press('Enter');
  check('Enter로 시작한다', await page.evaluate(() => __viewer.state.started));
  const rate = await page.evaluate(() => new Promise((resolve) => {
    const gaps = [];
    const t0 = performance.now();
    const f0 = __viewer.state.snap.frame;
    let last = t0;
    requestAnimationFrame(function loop(now) {
      const t = performance.now();
      gaps.push(now - last);
      last = now;
      if (t - t0 < 5000) return requestAnimationFrame(loop);
      gaps.sort((a, b) => a - b);
      resolve({
        ticksPerSecond: +(((__viewer.state.snap.frame - f0) * 1000) / (t - t0)).toFixed(2),
        rafMedianMs: +gaps[gaps.length >> 1].toFixed(2),
        rafMaxMs: +gaps.at(-1).toFixed(2),
      });
    });
  }));
  check('초당 약 60틱', Math.abs(rate.ticksPerSecond - 60) < 2, rate);

  await calm();
  const before = await snap();
  await key.down('ArrowLeft');
  await wait(400);
  await key.up('ArrowLeft');
  const after = await snap();
  check('실시간 걷기', after.player.x < before.player.x - 20, `${before.player.x} → ${after.player.x}`);

  // keydown과 keyup을 같은 순간에 보내 한 프레임 안에 끝나는 탭을 만든다
  const taps = await page.evaluate(async () => {
    const divide = classDef.skills.findIndex((x) => x.id === 'divide');
    let got = 0;
    for (let i = 0; i < 20; i++) {
      // 경직 중에는 입력이 버려지는 것이 정상이므로 쓸 수 있을 때 누른다
      while (!__viewer.state.skillMask[divide]) await new Promise(requestAnimationFrame);
      sent.length = 0;
      for (const type of ['keydown', 'keyup']) {
        document.body.dispatchEvent(new KeyboardEvent(type, { code: 'KeyR', bubbles: true, cancelable: true }));
      }
      await new Promise((r) => setTimeout(r, 150 + i));
      if (sent.filter((s) => s[3] === divide).length === 1) got++;
      if (__viewer.state.snap.outcome !== 'running') return `전투가 끝남 ${got}/${i + 1}`;
    }
    return got;
  });
  check('한 프레임보다 짧은 탭 20번이 모두 전달된다', taps === 20, String(taps));
  await shot('play');

  await key.press('p');
  const f = (await snap()).frame;
  await wait(300);
  check('일시정지', (await snap()).frame === f && await page.isVisible('#paused-badge'));
  await key.press('.');
  check('1프레임 진행 (키)', (await snap()).frame === f + 1);
  await key.press('Backquote');
  await page.click('#step');
  check('1프레임 진행 (버튼)', (await snap()).frame === f + 2);
  await key.press('Backquote');
}

async function movementKeys() {
  let a = await fresh();
  for (const [name, code, sign] of [['왼쪽', 'ArrowLeft', -1], ['오른쪽', 'ArrowRight', 1]]) {
    a = await fresh();
    await key.down(code);
    const b = await step(10);
    await key.up(code);
    check(`이동 ${name}`, (b.player.x - a.player.x) * sign > 5 && b.player.facing === sign, `x ${a.player.x} → ${b.player.x}`);
  }

  for (const code of ['Space']) {
    await fresh();
    await key.press(code);
    let b = await step(8);
    check(`점프 (${code})`, !b.player.grounded && b.player.y > 10, `y ${b.player.y}`);
    await key.press(code);
    const c = await step(3);
    check(`공중에서 볼트 (${code})`, c.player.air_jump_used && Math.abs(c.player.vx) > Math.abs(b.player.vx) + 100, `vx ${b.player.vx} → ${c.player.vx}`);
    await key.down('ArrowUp');
    await key.press(code);
    b = await step(3);
    await key.up('ArrowUp');
    check(`↑ + 점프로 윗볼트 (${code})`, b.player.up_jump_used && b.player.vy > 900, `vy ${b.player.vy}`);
  }
  let b = await fresh();
  await key.press('ArrowUp');
  b = await step(5);
  check('↑만으로는 뛰지 않는다', b.player.grounded);

  // 누르고 있으면 착지할 때마다 다시 뛴다
  await calm();
  await key.down('Space');
  const hops = await page.evaluate(() => {
    let n = 0;
    let was = true;
    for (let i = 0; i < 150; i++) {
      __viewer.step(1);
      const { grounded } = __viewer.state.snap.player;
      if (was && !grounded) n++;
      was = grounded;
    }
    return { n, volt: __viewer.state.snap.player.air_jump_used };
  });
  await key.up('Space');
  check('점프를 누르고 있으면 계속 뛴다', hops.n >= 3 && !hops.volt, hops);

  // HUD 칸으로도 누를 수 있다. 멈춘 채 한 프레임씩 진행하며 누르는 것은 개발자 정보를 켰을 때만 된다
  await key.press('Backquote');
  await fresh();
  const box = await page.locator('#slots .slot').first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  b = await step(3);
  await page.mouse.up();
  check('공격 칸 누르기', b.player.act !== null);
  await key.press('Backquote');

  await fresh();
  await key.down('ArrowDown');
  b = await step(3);
  await key.up('ArrowDown');
  const up = await step(2);
  check('엎드리기', b.player.crouching && !up.player.crouching);
}

async function skillKeys() {
  const keys = {
    maestro: 'q', einheit: 'w', ruefe: 'e', divide: 'r', marker: 'a', infinite: 's', bloom: 'd', storm: 'f',
    gathering: 'z', ruin: 'x', restore: 'c', burst: 'v', squall: 'b',
    dike: '3', grave: '4', tread: '5', glint: 'ShiftLeft', order: 't', territory: 'g', feather: 'y', blink: '-',
    styx: '1', erda_nova: '2',
    aura_weapon: 'u', overdrive: 'i', blessing: 'o', race_of_god: 'h', nobility: 'j', body_of_steel: 'k',
    will_of_erda: 'l', lef_will: ';',
  };
  for (const [id, code] of Object.entries(keys)) {
    const index = await skillIndex(id);
    await fresh();
    // 게더링과 블로섬은 오더로 검을 내보낸 뒤에만 쓸 수 있다
    if (['gathering', 'bloom'].includes(id)) {
      await key.press('t');
      await step(6);
    }
    const ready = await page.evaluate((i) => {
      for (let n = 0; n < 300 && !__viewer.state.skillMask[i]; n++) __viewer.step(1);
      return !!__viewer.state.skillMask[i];
    }, index);
    await key.press(code);
    const { player: p } = await step(1);
    const cooldown = await page.evaluate((i) => __viewer.state.cooldowns[i], index);
    const free = await page.evaluate((i) => classDef.skills[i].free_cast, index);
    const cast = p.act?.root === index || (free && cooldown > 0);
    check(`스킬 ${id} (${code})`, ready && cast && (['divide', 'grave'].includes(id) || cooldown > 0), `act=${JSON.stringify(p.act)} cd=${cooldown}`);
  }
  check('임페일·레조넌스가 없다', await skillIndex('impale') === -1 && await skillIndex('resonance') === -1);

  // 극딜 시퀀스는 버프를 한 번에 켠다
  await fresh();
  await key.press('v');
  const ran = await page.evaluate(() => {
    const steps = new Set();
    let frames = 0;
    for (; frames < 600; frames++) {
      __viewer.step(1);
      const { act } = __viewer.state.snap.player;
      if (!act || act.step === null) break;
      steps.add(classDef.skills[act.skill].id);
    }
    return { steps: [...steps].join(), frames, wanted: classDef.skills.find((s) => s.id === 'burst').sequence.join() };
  });
  check('극딜 시퀀스가 버프를 모두 금방 켠다', ran.steps === ran.wanted && ran.frames < 60, ran);

  // 블로섬 도중 오더를 쓰면 남은 후딜이 사라진다. 다른 스킬은 끊기지 않는다
  const length = async (code, cancel) => {
    await fresh();
    await key.press('t');
    await step(45);
    await key.press(code);
    await step(9);
    if (cancel) await key.press('t');
    return page.evaluate(() => {
      let n = 0;
      while (__viewer.state.snap.player.act && n < 60) { __viewer.step(1); n++; }
      return n;
    });
  };
  const [plain, cut, divide, uncut] = [await length('d', false), await length('d', true), await length('r', false), await length('r', true)];
  check('오더로 블로섬의 후딜만 끊긴다', cut < plain && divide === uncut, { plain, cut, divide, uncut });

  // 블링크: 공중에서 누르고 있으면 떠 있고, 떼면 떨어진다
  await calm();
  await key.press('Space');
  await step(12);
  await key.down('-');
  const y0 = (await step(2)).player.y;
  await key.press('r');
  const hover = (await step(60)).player;
  await shot('blink_float');
  await key.up('-');
  const fallen = (await step(60)).player;
  check('블링크로 떠 있는다', y0 > 40 && hover.y === y0 && hover.float_left > 200 && fallen.grounded, { y0, y: hover.y, left: hover.float_left, end: fallen.y });

  // 누르고 있는 동안만 이어지는 스킬
  const dike = await skillIndex('dike');
  await calm();
  await key.down('3');
  const held = (await step(120)).player.act;
  await key.up('3');
  const released = (await step(12)).player.act;
  check('다이크는 누르는 동안 이어진다', held?.skill === dike && released === null, { held, released });

  // 저장된 키가 새로 생긴 스킬의 기본 키와 겹쳐도 저장된 키가 남는다
  await page.evaluate(() => localStorage.setItem('boss-sim.keys.2', JSON.stringify({ divide: 'KeyG', jump: 'Space' })));
  const bound = await page.evaluate(async () => {
    const { Input } = await import('./game/input.js');
    const input = new Input(() => {});
    input.setClass(classDef, {});
    return input.keys;
  });
  check('저장한 키를 지킨다', bound.divide === 'KeyG' && bound.territory !== 'KeyG'
    && new Set(Object.values(bound)).size === Object.keys(bound).length, bound);
  await page.evaluate(() => localStorage.removeItem('boss-sim.keys.2'));
}

/** 공격 키를 누른 채로 하는 조작 */
async function attackHeld() {
  // 공격을 누른 채 다른 스킬을 누르고 있으면 지금 동작이 끝나자마자 나간다
  for (const [code, id] of [['v', 'burst'], ['b', 'squall'], ['a', 'marker'], ['x', 'ruin']]) {
    const index = await skillIndex(id);
    const lost = [];
    for (let offset = 0; offset < 30; offset += 3) {
      await fresh();
      await key.down('r');
      await step(1 + offset);
      await key.down(code);
      const started = await page.evaluate((root) => {
        for (let i = 0; i < 32; i++) {
          __viewer.step(1);
          if (__viewer.state.snap.player.act?.root === root) return true;
        }
        return false;
      }, index);
      await key.up(code);
      await key.up('r');
      if (!started) lost.push(offset);
    }
    check(`공격 중에 누르고 있는 ${id}`, lost.length === 0, `놓친 시점 ${JSON.stringify(lost)}`);
  }

  await fresh();
  await key.down('r');
  await step(10);
  const { facing } = (await snap()).player;
  const back = facing > 0 ? 'ArrowLeft' : 'ArrowRight';
  await key.down(back);
  let s = await step(40);
  check('공격 키를 누른 채 돌아선다', s.player.facing === -facing && s.player.act !== null);
  await key.up(back);
  await key.up('r');

  await fresh();
  await key.down(back);
  await key.down('r');
  s = await step(2);
  check('방향과 공격을 함께 누르면 그 방향으로 공격한다', s.player.facing === -facing && s.player.act !== null);
  await key.up('r');
  await key.up(back);
}

async function hudStates() {
  await fresh();
  await key.press('v');
  await step(5);
  check('시퀀스 진행 표시', (await page.innerText('#cast')).includes('1/7') && await page.locator('.slot.casting').count() >= 1,
    await page.innerText('#cast'));
  await shot('burst');

  await botUntil('s.player.respawn > 0');
  const fill = await page.evaluate(() => document.getElementById('hp-fill').style.transform);
  check('죽어 있는 동안 HP 막대가 비어 있다', fill === 'scaleX(0)' || fill === 'scaleX(0.000)', fill);
  await shot('dead');
  await page.click('#mode-manual');
}

/** 아주 큰 창에서는 글자와 스킬 칸이 커진다. 그래도 서로 겹치거나 화면을 벗어나지 않는다. */
async function bigScreen() {
  await Promise.all([[1920, 1080], [2200, 1100], [2560, 1300]].flatMap(([width, height]) => ['basic', 'adele'].map(async (job) => {
    const wide = await browser.newPage({ locale: 'ko-KR', viewport: { width, height } });
    wide.on('pageerror', (e) => errors.push(e.message));
    await wide.goto(`${url}?seed=7`);
    await wide.waitForFunction('window.__viewer');
    await wide.click(`#jobs button[value="${job}"]`);
    await wide.click('#start');
    await wide.keyboard.press('p');
    await wide.click('#mode-bot');
    await wide.evaluate(() => { for (let i = 0; i < 8; i++) __viewer.step(100); });
    await wide.hover('.slot-row:first-child .slot');
    await wide.waitForSelector('#skill-tip');
    const now = await wide.evaluate(() => {
      const parts = ['#modes', '.commands', '.boss-hud', '#buffs', '#history', '.bottom .vitals', '.slot-row:first-child', '.slot-row + .slot-row', '#handover', '#skill-tip'];
      const boxes = parts.map((q) => [q, document.querySelector(q)?.getBoundingClientRect()]).filter(([, r]) => r?.width && r.height);
      const bad = boxes.filter(([, r]) => r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight).map(([q]) => q);
      boxes.forEach(([a, x], i) => boxes.slice(i + 1).forEach(([b, y]) => {
        if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1) bad.push(`${a} × ${b}`);
      }));
      const cut = [...document.querySelectorAll('.slot kbd')].filter((k) => k.getBoundingClientRect().right > k.closest('.slot').getBoundingClientRect().right - 1);
      return { bad, cut: cut.map((k) => k.textContent), tile: document.querySelector('.slot-row:first-child .face').offsetWidth };
    });
    check(`${width}x${height} ${job}: 칸과 글자가 화면에 맞고 겹치지 않는다`, !now.bad.length && !now.cut.length && (width < 2200 ? now.tile === 62 : now.tile >= 70), now);
    if (shots) await wide.screenshot({ path: join(shots, `big_${width}_${job}.png`) });
    await wide.close();
  })));
}

async function settings() {
  await fresh();
  await key.press('p'); // 재개
  await page.click('#open-settings');
  const { frame } = await snap();
  await wait(200);
  check('설정을 여는 동안 멈춘다', (await snap()).frame === frame && await page.isVisible('#resume'));
  await shot('settings');
  await page.click('#resume');
  await wait(50);
  await key.press('Space');
  await wait(100);
  const s = await snap();
  check('계속하기 뒤 Space로 점프한다', s.frame > frame && s.player.y > 0, s.player.y);
  await page.click('#open-settings');
  await page.click('#mult-presets button[value="2"]');
  check('배율을 바꾸면 처음부터 준비한다', (await snap()).frame === 0 && !await page.isVisible('#resume'));
  await page.click('#mult-presets button[value="1"]');
  await page.click('#start');
  await wait(100);
  check('시작하면 진행된다', (await snap()).frame > 0 && !await page.isVisible('#settings'));
  await key.press('p');
  await duelTab();
}

/** 시작 화면의 '1대1 대전' 탭. 싸우던 중이면 한 번 더 눌러야 넘어간다. */
async function duelTab() {
  const at = (name) => new URL(page.url()).pathname.endsWith(name);
  const asking = () => page.evaluate(() => document.getElementById('open-duel').classList.contains('asking'));
  const covered = () => page.evaluate(() => document.documentElement.className);
  const arrived = () => page.waitForURL(/duel\.html/, { timeout: 5000 }).then(() => page.waitForFunction("window.__duel && document.documentElement.className === 'opening'", null, { timeout: 5000 })).then(() => true, () => false);
  const fight = async () => {
    await page.click('#start');
    await wait(100);
    await page.click('#open-settings');
  };

  await page.goto(url);
  await page.waitForFunction('window.__viewer');
  await page.click('#open-duel');
  check('대전 탭: 싸우기 전에는 한 번에 넘어가고 가림막이 걷힌다', await arrived(), page.url());
  await page.click('#to-boss');
  await page.waitForFunction("window.__viewer && document.documentElement.className === 'opening'", null, { timeout: 5000 });
  check('대전 탭: 보스전으로 돌아오면 가림막이 걷힌다', !at('duel.html') && await page.isVisible('#settings'), page.url());

  await fight();
  const before = await page.textContent('#duel-note');
  await page.dblclick('#open-duel');
  await wait(300);
  check('대전 탭: 싸우는 중에 누르면 묻기만 하고, 잇달아 두 번 눌러도 남는다', !at('duel.html') && await asking() && await page.textContent('#duel-note') !== before && await page.textContent('#open-duel b') === '1대1 대전' && await covered() !== 'leaving');
  await wait(4000);
  check('대전 탭: 4초가 지나면 되돌아온다', !await asking() && await page.textContent('#duel-note') === before);
  await page.focus('#open-duel');
  // 여기서는 키 반복이 누름을 만들지 않아, 막았는지를 따로 본다
  await page.evaluate(() => {
    window.leaked = 0;
    window.addEventListener('keydown', (e) => { if (e.repeat && !e.defaultPrevented) window.leaked++; });
  });
  for (let i = 0; i < 20; i++) {
    await key.down('Enter'); // 떼지 않고 다시 누르면 키 반복이다
    await wait(40);
  }
  await key.up('Enter');
  check('대전 탭: Enter를 누르고 있어도 묻기만 한다', !at('duel.html') && await asking() && await page.evaluate(() => window.leaked) === 0);
  await page.click('#resume');
  await page.click('#open-settings');
  check('대전 탭: 설정을 닫으면 묻던 것을 그만둔다', !await asking());
  await page.click('#open-duel');
  await wait(450);
  await page.click('#open-duel');
  check('대전 탭: 한 번 더 누르면 넘어간다', await arrived(), page.url());
  await page.goBack();
  await page.waitForFunction('window.__viewer');
  check('대전 탭: 뒤로 오면 가림막도 물음도 없다', !await asking() && !(await covered()).match(/leaving|arriving/), await covered());
  // 브라우저가 페이지를 그대로 간직했다가 되살리는 경우
  const restored = await page.evaluate(() => {
    document.documentElement.classList.add('leaving');
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    return document.documentElement.className;
  });
  check('대전 탭: 되살아난 페이지에도 가림막이 없다', restored !== 'leaving', restored);

  const order = [];
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 4; i++) {
    await key.press('Tab');
    order.push(await page.evaluate(() => document.activeElement.id));
  }
  check('대전 탭: Tab은 보이는 차례대로 간다', String(order) === 'open-duel,mode-manual,mode-ai,mode-bot', order);

  for (const [width, height, isMobile] of [[1280, 720], [1920, 1080], [844, 390, true], [667, 375, true], [360, 740, true]]) {
    for (const locale of ['ko-KR', 'en-US', 'ja-JP']) {
      const context = await browser.newContext({ locale, viewport: { width, height }, isMobile, hasTouch: isMobile });
      if (height > width) await context.addInitScript(() => localStorage.setItem('facing', 'portrait'));
      const other = await context.newPage();
      other.on('pageerror', (e) => errors.push(e.message));
      await other.goto(url);
      await other.waitForFunction('window.__viewer');
      await other.evaluate(() => document.fonts.ready);
      const fits = () => other.evaluate(() => {
        const box = document.getElementById('open-duel').getBoundingClientRect();
        return [...document.querySelectorAll('#open-duel :is(b, small)')].filter((el) => el.offsetParent).every((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= box.left && r.right <= box.right && r.bottom <= box.bottom && r.height < 36;
        });
      });
      const plain = await fits();
      await other.click('#start');
      await other.waitForTimeout(100);
      await other.click('#open-settings');
      await other.click('#open-duel');
      check(`대전 탭: 글이 한 줄에 들어온다 ${width}x${height} ${locale}`, plain && await fits() && await other.isVisible('#duel-note'));
      await context.close();
    }
  }
}

/** 직업을 바꾸면 화면과 키가 그 직업의 것으로 바뀐다. */
async function basicClass() {
  await loading();
  const look = () => page.evaluate(() => ({
    job: JSON.parse(__viewer.sim.class_json()).id,
    slots: [...document.querySelectorAll('.slot:not(.away) .name')].map((e) => e.textContent).join(),
    shown: ['resource-bar', 'cut-setting'].filter((id) => !document.getElementById(id).hidden).join(),
    help: document.getElementById('help').textContent,
  }));
  const adele = await look();
  check('아델 화면', adele.job === 'adele' && adele.shown === 'resource-bar,cut-setting' && adele.help.includes('극딜'), adele);
  await loading('basic');
  const basic = await look();
  check('기본 캐릭터 화면', basic.job === 'basic' && basic.slots === '기본공격,점프,대시,무적' && basic.shown === '' && !basic.help.includes('극딜'), basic);
  await page.reload();
  await page.waitForFunction('window.__viewer');
  check('고른 직업이 남는다', (await look()).job === 'basic');

  await key.press('Enter');
  await key.press('p');
  await calm();
  const keys = await page.evaluate(() => { const { attack, interact, guard } = __viewer.input.keys; return [attack, interact, guard].join(); });
  check('기본 키는 A 공격, S 제단, D 무적', keys === 'KeyA,KeyS,KeyD', keys);
  await key.press('a');
  check('기본공격', (await step(1)).player.act?.skill === 0);
  for (const code of ['ControlLeft', 'AltLeft']) {
    await step(40);
    await key.press(code);
    const { player } = await step(1);
    check(`지정하지 않은 ${code}는 아무 일도 하지 않는다`, player.act === null && player.grounded);
  }
  await key.press('ShiftLeft');
  check('대시', (await step(3)).player.dash_left > 0);
  await step(30);
  await key.press('d');
  check('무적', (await step(2)).player.iframe > 100);
  await step(20);
  await step(130); // 대시 쿨타임이 끝날 때까지
  await key.press('Space');
  await step(8);
  await key.press('ShiftLeft');
  const air = (await step(2)).player;
  check('공중에서는 대시가 안 된다', !air.grounded && air.dash_left === 0);
  await key.press('Space');
  const p = (await step(2)).player;
  check('공중 점프', p.air_jump_used && !p.up_jump_used);
  await step(90);
  await key.press('Space');
  await step(8);
  await key.down('ArrowUp');
  await key.press('Space');
  const up = (await step(2)).player;
  await key.up('ArrowUp');
  check('윗점프', up.up_jump_used && up.vy > 900, `vy ${up.vy}`);
  await step(8);
  await key.press('Space');
  const again = (await step(2)).player;
  check('윗점프 뒤에는 더 뛰지 않는다', !again.air_jump_used && again.vx === up.vx, `vx ${again.vx}`);

  await calm();
  await step(130); // 대시 쿨타임이 끝날 때까지
  const { facing } = await key.press('a').then(() => step(3)).then((s) => s.player);
  const x = (await snap()).player.x;
  const back = facing > 0 ? 'ArrowLeft' : 'ArrowRight';
  await key.down(back);
  await key.press('ShiftLeft');
  const dashed = (await step(5)).player;
  await key.up(back);
  check('공격 중 반대쪽 대시', (dashed.x - x) * facing < -40 && dashed.facing === facing && dashed.act !== null,
    `${Math.round(x)}→${Math.round(dashed.x)}, 보는 방향 ${facing}`);
  await page.click('#mode-bot');
  await fresh(3);
  const s = await step(300);
  check('봇이 기본공격으로 싸운다', s.boss.hp < s.boss_max_hp);
  await shot('basic_play');
  await page.evaluate(() => { while (__viewer.state.snap.outcome === 'running') __viewer.step(200); });
  await shot('basic_result');
  await page.click('#mode-manual');
}

/** 제단까지 걸어가 상호작용 키를 누르고 있는다. 정화하면 그때의 스냅샷, 실패하면 null. */
async function purify() {
  let held = null;
  let most = 0;
  let s = await snap();
  await key.down('n');
  while (s.gimmick.altar && s.outcome === 'running') {
    const { altar } = s.gimmick;
    if (altar.taps >= 5 && most < 5) await shot('altar');
    most = Math.max(most, altar.taps);
    const dx = altar.x - s.player.x;
    const want = Math.abs(dx) < 30 ? null : dx > 0 ? 'ArrowRight' : 'ArrowLeft';
    if (want !== held) {
      if (held) await key.up(held);
      if (want) await key.down(want);
      held = want;
    }
    if (Math.abs(dx) > 300) await key.press('ShiftLeft');
    s = await step(2);
  }
  if (held) await key.up(held);
  await key.up('n');
  return most > 0 && s.gimmick.candles === 0 && s.gimmick.red === 0 ? { s, most } : null;
}

async function altarKey() {
  // 보스가 닿으면 제단이 부서지므로 성공할 때까지 다른 전투로 다시 해 본다
  for (let seed = 1; seed <= 60; seed++) {
    if (await botUntil('s.gimmick.altar && s.gimmick.red > 0 && s.player.respawn === 0', [seed]) === null) continue;
    const before = (await snap()).gimmick;
    await page.click('#mode-manual');
    const done = await purify();
    if (!done) continue;
    const { green, red } = done.s.gimmick;
    check('제단 해제', green > before.green,
      `시드 ${seed}, 초록 ${before.green}→${green}, 빨강 ${before.red}→${red}`);
    const p = done.s.player;
    check('해제 뒤 HP 고정', p.hp_lock > 300 && await page.isVisible('#hp-bar.locked') && (await page.textContent('#buffs')).includes('HP 고정'), `${p.hp_lock}프레임`);
    await shot('hp_lock');
    return;
  }
  check('제단 해제', false, '시드 60개에서 성공하지 못함');
}

/** 새 전투 10판을 끝까지 AI에게 맡기고 이긴 판을 센다. */
const aiClears = () => page.evaluate(() => {
  const { sim } = __viewer;
  let n = 0;
  for (let seed = 1; seed <= 10; seed++) {
    sim.reset(seed);
    let s;
    do {
      for (let i = 0; i < 60; i++) sim.tick_ai();
      s = JSON.parse(sim.snapshot());
    } while (s.outcome === 'running');
    n += s.outcome === 'clear';
  }
  return n;
});

/** 승률 파일이 없거나 깨져도 전투는 그대로 되는지. 늘 90%라고 하는 작은 파일도 만들어 읽힌다. */
async function winFile() {
  const head = Buffer.from(JSON.stringify({ class: 'basic', damage_mult: 1.5, nets: [[16, 1]] }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  const values = Buffer.alloc(17 * 2);
  values.writeUInt16LE(0x4065, 32); // 편향 2.197 (반정밀도)
  const files = {
    '깨진 파일': { body: Buffer.from('WIN1') },
    '없는 파일': { status: 404, body: '' },
    '작은 파일': { body: Buffer.concat([Buffer.from('WIN1'), size, head, values]) },
  };
  for (const [name, answer] of Object.entries(files)) {
    const other = await browser.newPage({ locale: 'ko-KR' });
    other.on('pageerror', (e) => errors.push(e.message));
    await other.route('**/basic_win.bin*', (route) => route.fulfill(answer));
    await other.goto(url);
    await other.waitForFunction('window.__viewer');
    await other.click('#jobs button[value="basic"]');
    await other.click('#start');
    await other.waitForTimeout(500);
    const look = () => other.evaluate(() => [document.getElementById('win').hidden, document.getElementById('win').textContent, __viewer.state.snap.frame > 5]);
    const basic = await look();
    if (name === '작은 파일') {
      await other.click('#open-settings');
      await other.click('#jobs button[value="adele"]');
      await other.click('#start');
      await other.waitForTimeout(300);
      const adele = await look();
      check('예상 승률: 파일을 읽고, 배우지 않은 직업이면 숨긴다', !basic[0] && basic[1] === '예상 승률 90%' && adele[0] && adele[2], { basic, adele });
    } else {
      check(`예상 승률: ${name}이면 칸만 없다`, basic[0] && basic[2], basic);
    }
    await other.close();
  }
}
/** 공개한 웹에서는 준비 중인 직업을 고를 수 없다. 예전에 고른 것이 저장돼 있어도 기본 직업으로 시작한다. */
async function closedJob() {
  const other = await browser.newPage({ locale: 'ko-KR' });
  other.on('pageerror', (e) => errors.push(e.message));
  await other.goto(url);
  await other.evaluate(() => localStorage.setItem('class', 'adele'));
  await other.goto(`${url}?closed`);
  await other.waitForFunction('window.__viewer');
  const adele = other.locator('#jobs button[value="adele"]');
  const [disabled, text] = [await adele.isDisabled(), await adele.innerText()];
  await adele.click({ force: true });
  await other.evaluate(() => document.querySelector('#jobs button[value="adele"]').click());
  await other.click('#start');
  await other.waitForTimeout(300);
  const id = () => other.evaluate(() => JSON.parse(__viewer.sim.class_json()).id);
  const played = await id();
  await other.click('#mode-ai');
  await other.waitForFunction("__viewer.state.mode === 'ai'");
  check('준비 중인 직업은 고를 수 없다', disabled && text.includes('준비 중') && played === 'basic' && await id() === 'basic', { disabled, text, played });
  if (shots) {
    await other.click('#open-settings');
    await other.screenshot({ path: join(shots, 'closed_job.png') });
  }
  await other.close();
}

/** 예상 승률. 적는 방법은 값을 정해서 넣고 본다. */
async function winChance() {
  await loading('basic');
  if (await page.isVisible('#start')) await page.click('#start'); // 시작할 때 승률 파일을 받는다
  await page.waitForSelector('#win:not([hidden])', { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => __viewer.sim.set_damage_mult(1.5));
  await fresh();
  const start = await page.evaluate(() => __viewer.sim.win_chance());
  check('예상 승률: 하드 시작은 높다', start > 0.7 && start <= 1, start);
  await winFile();
  const put = (value) => page.evaluate((v) => { __viewer.sim.win_chance = () => v; }, value);
  const shown = async () => (await page.isVisible('#win') ? page.innerText('#win') : null);
  const texts = [];
  for (const value of [0.724, 0.001, 0.9996, 0, 1]) {
    await put(value);
    await fresh();
    texts.push(await shown());
  }
  check('예상 승률: 단정하지 않는다', texts.join() === '예상 승률 72%,예상 승률 1% 미만,예상 승률 99% 초과,예상 승률 1% 미만,예상 승률 99% 초과', texts);
  await put(0.8);
  await fresh();
  await shot('win');
  const near = await page.locator('#win').boundingBox();
  const tip = async (x, y) => { await page.mouse.move(x, y); return page.evaluate(() => getComputedStyle(document.getElementById('win'), '::after').content.includes('이길 확률')); };
  const middle = near.y + near.height / 2;
  const tips = [await tip(near.x + 5, middle), await tip(near.x - 12, middle), await tip(near.x + 20, near.y + near.height + 12), await tip(near.x - 40, middle), await tip(near.x + 20, near.y + near.height + 40)];
  await page.mouse.move(near.x + 5, middle);
  const clear = await page.evaluate(() => {
    const [win, scythe] = ['win', 'scythe'].map((id) => document.getElementById(id));
    return win.getBoundingClientRect().top + parseFloat(getComputedStyle(win, '::after').top) >= scythe.getBoundingClientRect().bottom;
  });
  check('예상 승률: 설명이 영혼베기 시간을 가리지 않는다', clear);
  check('예상 승률: 마우스가 근처에 오면 설명이 뜨고 멀면 안 뜬다', tips.join() === 'true,true,true,false,false', tips);
  // 터치가 되는 노트북은 마우스가 있어도 (hover: none)일 수 있다
  const hybrid = await browser.newContext({ viewport: { width: 1536, height: 730 }, hasTouch: true, locale: 'ko-KR' });
  const other = await hybrid.newPage();
  await other.goto(url);
  await other.waitForFunction(() => window.__viewer?.state?.snap);
  if (await other.isVisible('#start')) await other.click('#start');
  await other.waitForSelector('#win:not([hidden])');
  const seen = () => other.evaluate(() => { const c = getComputedStyle(document.getElementById('win'), '::after'); return c.content.includes('이길 확률'); });
  const spot = await other.locator('#win').boundingBox();
  const touches = [await seen()];
  await other.touchscreen.tap(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await other.waitForTimeout(400);
  touches.push(await seen());
  await other.waitForTimeout(4000);
  touches.push(await seen());
  await other.touchscreen.tap(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await other.waitForTimeout(200);
  touches.push(await seen());
  await other.mouse.move(5, 700);
  await other.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await other.waitForTimeout(400);
  touches.push(await seen());
  await hybrid.close();
  check('예상 승률: 터치 기기에서도 누르거나 마우스를 대면 뜨고 저절로 사라진다', touches.join() === 'false,true,false,true,true', touches);
  await put(0.4);
  const number = async (ticks) => { await step(ticks); return parseInt((await shown()).replace(/\D+/, ''), 10); };
  const path = [await number(25), await number(10), await number(160)];
  check('예상 승률: 부드럽게 바뀐다', path[0] > path[1] && path[0] < 80 && path[1] > 41 && Math.abs(path[2] - 40) <= 1, path);
  await fresh();
  check('예상 승률: 새 전투는 바로 새 값이다', await shown() === '예상 승률 40%', await shown());
  await put(-1);
  await fresh();
  check('예상 승률: 보여 줄 수 없으면 칸이 없다', await shown() === null);
  await put(0.5);
  await fresh();
  const before = await shown();
  for (let i = 0; i < 40 && (await snap()).outcome === 'running'; i++) await step(1000);
  check('예상 승률: 전투가 끝나면 사라진다', before !== null && (await snap()).outcome !== 'running' && await page.isHidden('#win'));
  const sizes = [];
  for (const [width, height] of [[1000, 700], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await fresh();
    sizes.push(await page.evaluate(() => {
      const [a, b, c] = ['boss-state', 'win', 'boss-hp'].map((id) => document.getElementById(id).getBoundingClientRect());
      return a.right <= b.left && b.right <= c.left && Math.abs(b.bottom - c.bottom) < 12;
    }));
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  check('예상 승률: 보스 이름, HP와 겹치지 않는다', sizes.every(Boolean), sizes);
  await page.evaluate(() => { delete __viewer.sim.win_chance; });
}
async function watchAi() {
  const poison = () => page.evaluate(() => JSON.parse(__viewer.sim.boss_json()).mist.damage_per_second);
  const normal = await poison();
  await page.click('#open-settings');
  await page.click('#levels button[value="extreme"]');
  await page.click('#mult-presets button[value="1.5"]');
  await page.click('#watch-ai');
  await page.waitForFunction("__viewer.state.mode === 'ai' && __viewer.state.started");
  check('익스트림을 고르면 AI도 익스트림에서 싸운다', await poison() > normal * 2.9, await poison());
  await key.press('p');
  const hardClears = await aiClears();
  check('AI가 익스트림도 클리어한다', hardClears >= 8, `10판 중 ${hardClears}판`);
  await page.click('#open-settings');
  await page.click('#levels button[value="hard"]');
  await page.click('#start');
  await key.press('p');
  const info = () => page.evaluate(() => [JSON.parse(__viewer.sim.class_json()).id, __viewer.sim.damage_mult()]);
  // 고른 배율 그대로 싸운다. 배우지 않은 직업이면 기본 캐릭터로 바꾼다
  for (const mult of ['1', '1.1', '1.2', '2']) {
    await page.click('#open-settings');
    await page.click('#jobs button[value="adele"]');
    await page.click(`#mult-presets button[value="${mult}"]`);
    await page.click('#watch-ai');
    await page.waitForFunction("__viewer.state.mode === 'ai' && !__viewer.state.settingsOpen");
    check(`AI가 고른 ${mult}배로 싸운다`, String(await info()) === `basic,${mult}`, await info());
    const warned = await page.isVisible('#notice') && (await page.textContent('#notice')).includes('자주 집니다');
    check(`${mult}배에서 AI가 자주 지는지 알린다`, warned === (Number(mult) < 1.2), await page.textContent('#notice'));
  }
  await page.click('#open-settings');
  await page.click('#jobs button[value="adele"]');
  await page.click('#mult-presets button[value="1.5"]');
  const kept = await page.evaluate(() => [localStorage.getItem('class'), localStorage.getItem('damage-mult')]);
  await page.click('#watch-ai');
  await page.waitForFunction("__viewer.state.mode === 'ai' && __viewer.state.started");
  check('AI는 배운 직업으로 싸운다', String(await info()) === 'basic,1.5' && !await page.isVisible('#settings'), await info());
  check('AI를 봐도 내 설정은 그대로 저장돼 있다', String(kept) === String(await page.evaluate(() => [localStorage.getItem('class'), localStorage.getItem('damage-mult')])));
  await key.press('p');
  const clears = await aiClears();
  check('AI가 여러 판을 클리어한다', clears >= 8, `10판 중 ${clears}판`);
  await fresh();
  const s = await step(1800);
  await shot('ai');
  check('AI가 화면에서 싸운다', s.boss.hp < s.boss_max_hp && s.outcome === 'running');
  const rows = () => page.$$eval('#history li', (all) => all.map((li) => [...li.children].map((e) => e.textContent)));
  const seen = await rows();
  check('AI의 최근 행동을 보여준다', seen.length === 8 && seen.some(([, name]) => name === '기본공격') && seen.every(([mark, name], i) => mark && name && (i === 0 || name !== seen[i - 1][1] || mark !== seen[i - 1][0])), seen);
  // 화면의 횟수는 실제로 나간 공격과 같다
  await fresh();
  const [cast, shown] = await page.evaluate(async () => {
    const { ActionHistory } = await import('./game/history.js');
    const { sim, state } = __viewer;
    const log = new ActionHistory(document.createElement('ol'), JSON.parse(sim.actions_json()), JSON.parse(sim.class_json()).skills);
    let [cast, shown, row, times] = [0, 0, null, 0];
    let { player } = state.snap;
    for (let i = 0; i < 1800; i++) {
      sim.tick_ai();
      log.tick(sim.decided_action(), player);
      ({ player } = JSON.parse(sim.snapshot()));
      cast += JSON.parse(sim.events()).filter((e) => e.type === 'skill_started' && e.skill === 0).length;
      if (log.now?.kind === 'main_attack' && (log.now !== row || log.now.times !== times)) shown++;
      [row, times] = [log.now, log.now?.times];
    }
    return [cast, shown];
  });
  check('공격 횟수를 맞게 센다', cast > 15 && Math.abs(cast - shown) <= 1, [cast, shown]);
  await page.click('#mode-manual');
  check('직접 플레이에서는 보이지 않는다', !await page.isVisible('#history'));
  check('AI가 싸우던 전투를 이어받는다', (await step(1)).frame === s.frame + 1);
  await page.click('#mode-ai');
  await wait(100);
  check('같은 조건이면 그 전투를 다시 AI에게 맡긴다', (await snap()).frame >= s.frame);
  await page.click('#open-settings');
  await page.click('#jobs button[value="adele"]');
  check('배우지 않은 직업을 고르면 직접 플레이로 돌아온다', await page.evaluate(() => __viewer.state.mode) === 'manual');
}

/** 손가락 조작: 크기마다 배치를 보고, 여러 손가락으로 움직이며 때려 본다. */
/** 맵의 왼쪽 끝, 가운데, 오른쪽 끝에 선 캐릭터를 가리는 버튼과 표시. 페이지에 `hides`로 넣는다. */
const HIDES = `window.hides = () => {
  const { renderer: r, state } = __viewer;
  const at = (e) => { let [x, y] = [0, 0]; for (let p = e; p; p = p.offsetParent) [x, y] = [x + p.offsetLeft, y + p.offsetTop]; return [x, y, x + e.offsetWidth, y + e.offsetHeight]; };
  const things = [...document.querySelectorAll('.pad, .actions-pad .slot, .slots .slot, .vitals, #handover')].filter((e) => e.offsetWidth && !e.classList.contains('away'));
  const px = r.canvas.width / r.canvas.clientWidth;
  const out = [];
  for (const x of [21, 896, 1771]) {
    r.moveCamera({ ...state.snap.player, x, y: 0 }, null);
    const [left, right] = [x - 21, x + 21].map((v) => (r.ox + (v - r.cam.x) * r.k) / px);
    const [top, bottom] = [690 - 80, 690].map((v) => (r.oy + v * r.k) / px);
    if (left < 0 || right > r.canvas.clientWidth || top < 0 || bottom > r.canvas.clientHeight) out.push(x + ' 화면 밖');
    for (const e of things) {
      const [a, b, c, d] = at(e);
      const round = e.closest('.pad, .actions-pad'); // 둥근 버튼은 모서리가 비어 있다
      const cx = (a + c) / 2, cy = (b + d) / 2;
      const hit = round ? Math.hypot(Math.max(left - cx, 0, cx - right), Math.max(top - cy, 0, cy - bottom)) < (c - a) / 2 - 1
        : left < c - 1 && right > a + 1 && top < d - 1 && bottom > b + 1;
      if (hit) out.push(x + ' ' + (e.dataset.id ?? e.id ?? '') + e.className);
    }
  }
  // 가장 높이 뛰어도 위쪽 표시 아래에 있다 (발 높이 403은 윗점프의 꼭대기)
  r.moveCamera({ ...state.snap.player, x: 896, y: 403 }, null);
  const head = (r.oy + (690 - 403 - 80 + r.cam.y) * r.k) / px;
  const hud = document.querySelector('.fight');
  if (head < at(hud)[3] - 4) out.push('윗점프 ' + Math.round(head) + ' < ' + at(hud)[3]);
  r.moveCamera(state.snap.player, null);
  return out;
};`;

async function mobile() {
  const sizes = { 가로: [844, 390], '가로 (주소창)': [780, 330], '작은 가로': [667, 375], 세로: [390, 844], '세로 (주소창)': [360, 640], 태블릿: [1024, 768] };
  for (const [name, [width, height]] of Object.entries(sizes)) {
    const context = await browser.newContext({ locale: 'ko-KR', viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
    await facing(context, width > height ? 'landscape' : 'portrait');
    const phone = await context.newPage();
    phone.on('pageerror', (e) => errors.push(e.message));
    phone.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
    await phone.addInitScript(HIDES);
    await phone.goto(`${url}?seed=7`);
    await phone.waitForFunction('window.__viewer');
    const inside = (selector) => phone.evaluate((s) => {
      const shown = [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      return shown.length > 0 && shown.every((r) => r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5);
    }, selector);
    check(`${name}: 시작 화면이 다 보인다`, await inside('#settings .card, #start, #watch-ai'));
    for (const job of ['adele', 'basic']) {
      if (await phone.isVisible('#open-settings') && !await phone.isVisible('#settings')) await phone.tap('#open-settings');
      await phone.tap(`#jobs button[value="${job}"]`);
      await phone.tap('#start');
      await wait(80);
      const layout = await phone.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const game = box(document.getElementById('game'));
        const fills = game.width === innerWidth && game.height === innerHeight;
        const covers = hides();
        const main = [...document.querySelectorAll('.actions-pad .slot')].map((e) => box(e).width);
        const small = [...document.querySelectorAll('.slots .slot')].map((e) => box(e).width).filter((w) => w);
        return { fills, covers, smallest: Math.min(...main), small: Math.min(60, ...small), width: game.width, height: game.height };
      });
      const fits = await inside('.pad, .slot, .bar, #game, #modes button, .commands button');
      check(`${name} ${job}: 전투가 화면을 채우고 버튼이 캐릭터를 가리지 않는다`, fits && layout.fills && !layout.covers.length && layout.smallest >= 64 && layout.small >= 50, layout);
      if (shots) await phone.screenshot({ path: join(shots, `mobile_${width}x${height}_${job}.png`) });
      if (job === 'adele') {
        const seen = new Set();
        for (let i = 0; i < 3; i++) {
          for (const id of await phone.$$eval('.slots .slot', (all) => all.filter((e) => e.offsetWidth).map((e) => e.dataset.id))) seen.add(id);
          await phone.tap('.slots .more');
        }
        const spot = () => phone.$eval('.slots .slot:not([hidden])', (e) => e.dataset.id);
        await phone.tap('.slots .more');
        const second = await spot();
        await phone.setViewportSize({ width, height: height - 30 });
        await wait(50);
        const stays = await spot() === second;
        await phone.setViewportSize({ width, height });
        check(`${name}: 주소창이 접혀도 보던 칸이 그대로다`, stays);
        check(`${name}: 작은 칸을 넘기면 모든 스킬이 나온다`, seen.size === await phone.locator('.slots .slot').count() && seen.size === 21, seen.size);
      }
    }
    await tools(phone, name, inside);
    if (name === '가로' || name === '세로') await fingers(phone, context, name);
    if (!name.includes('태블릿')) await turning(phone, context, name, inside);
    await context.close();
  }
}

/** 버튼을 끌어서 옮기고 크기를 바꾼다. 다시 열어도 그대로이고, 옮긴 자리에서 눌린다. */
async function placing() {
  const sizes = { 가로: [844, 390], '작은 가로': [667, 375], 세로: [390, 844], '세로 (회전)': [390, 844, true] };
  await Promise.all(Object.entries(sizes).map(async ([name, [width, height, turned = false]]) => {
    const context = await browser.newContext({ locale: 'ko-KR', viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await facing(context, width > height ? 'landscape' : 'portrait');
    const phone = await context.newPage();
    phone.on('pageerror', (e) => errors.push(e.message));
    phone.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()));
    const cdp = await context.newCDPSession(phone);
    const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const ready = async () => {
      await phone.goto(`${url}?seed=7`);
      await phone.waitForFunction('window.__viewer');
    };
    const shot = (what) => shots && phone.screenshot({ path: join(shots, `placing_${width}x${height}${turned ? '_turned' : ''}_${what}.png`) });
    const at = (selector) => phone.evaluate((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
    }, selector);
    const near = (a, b, by = 2) => Math.hypot(a.x - b.x, a.y - b.y) <= by && Math.abs(a.w - b.w) <= by;
    /** 페이지 기준으로 dx, dy만큼 끈다 */
    const drag = async (selector, dx, dy) => {
      const from = await at(selector);
      const [x, y] = turned ? [-dy, dx] : [dx, dy];
      await touch('touchStart', { x: from.x, y: from.y });
      for (const t of [0.3, 0.7, 1]) await touch('touchMove', { x: from.x + x * t, y: from.y + y * t });
      await touch('touchEnd');
      return { ...from, x: from.x + x, y: from.y + y };
    };
    const open = async () => {
      if (!await phone.isVisible('#settings')) await phone.tap('#open-settings');
      await phone.tap('#place');
    };
    const [jump, pad] = ['.slot[data-id="jump"]', '#pad'];

    await ready();
    await phone.tap('#jobs button[value="basic"]');
    // 처음 시작할 때 한 번만 버튼을 옮길 수 있다고 알린다
    const told = async () => {
      await phone.tap('#start');
      const on = await phone.isVisible('#notice') && (await phone.textContent('#notice')).includes('버튼');
      await ready();
      return on;
    };
    const first = await told();
    check(`${name}: 버튼을 옮길 수 있다고 처음 한 번만 알린다`, first && !await told());
    // 아래로 더 있을 때만 화살표가 보인다
    const more = () => phone.evaluate(async () => {
      const el = document.querySelector('.sheet');
      const shown = (part) => new Promise((done) => { setTimeout(() => done(Number(getComputedStyle(el, part).opacity) > 0.9), 260); });
      const left = el.scrollHeight - el.clientHeight;
      const top = [await shown('::before'), await shown('::after')];
      el.scrollTop = left;
      const end = [await shown('::before'), await shown('::after')];
      el.scrollTop = 0;
      return { left, top, end };
    });
    const hint = await more();
    const rows = await phone.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      const tops = [...document.querySelectorAll('#mult-presets button')].map((el) => el.offsetTop);
      return { rows: new Set(tops).size, over: sheet.scrollWidth - sheet.clientWidth };
    });
    check(`${name}: 배율 버튼이 한 줄이고 옆으로 넘치지 않는다`, rows.rows === 1 && rows.over === 0, rows);
    const long = hint.left > 24;
    check(`${name}: 설정에 위나 아래로 더 있으면 그쪽에만 표시한다`, String([hint.top, hint.end]) === String([false, long, long, false]), hint);
    if (turned) await phone.tap('#settings .turn');
    const home = [await at(jump), await at(pad)];
    const room = () => phone.evaluate(() => __viewer.renderer.room);
    const roomBefore = await room();
    await open();
    const same = near(await at(jump), home[0]) && near(await at(pad), home[1]);
    check(`${name}: 배치 화면을 열어도 버튼은 제자리에 있다`, same && await phone.isVisible('.slot[data-id="interact"]') && !await phone.isVisible('#settings'));
    await touch('touchStart', await at(jump));
    await touch('touchEnd');
    check(`${name}: 누르기만 하면 자리는 그대로이고 스킬도 나가지 않는다`, near(await at(jump), home[0]) && await phone.evaluate(() => __viewer.input.held.size) === 0);
    const wide = width > height || turned;
    const want = await drag(jump, wide ? -60 : 10, wide ? -30 : 24);
    check(`${name}: 끈 만큼 옮겨진다`, near(await at(jump), want), [await at(jump), want]);
    await phone.tap('#placing .larger');
    const large = await at(jump);
    check(`${name}: 고른 버튼을 키운다`, large.w > want.w * 1.05 && await phone.textContent('#placing .size') === '110%', large);
    await shot('edit');
    // 옮기지 않은 패드는 조금 벗어나 눌러도 받고, 패드를 바닥선 위아래로 옮겨도 전투의 크기는 그대로다
    const spare = await phone.evaluate(([turn]) => {
      const r = document.querySelector('#pad').getBoundingClientRect();
      const [x, y] = turn ? [r.right + 20, r.top + r.height / 2] : [r.left + r.width / 2, r.top - 20];
      return document.elementFromPoint(x, y)?.id;
    }, [turned]);
    const zoom = () => phone.evaluate(() => { __viewer.renderer.draw(__viewer.state.snap, { debug: false, boxes: null, events: [] }); return __viewer.renderer.viewW; });
    const zooms = [await zoom()];
    for (const dy of [-60, -60, -60]) {
      await drag(pad, 0, dy);
      zooms.push(await zoom());
    }
    check(`${name}: 옮기지 않은 패드의 여유와 전투의 크기는 그대로다`, spare === 'pad' && new Set(zooms).size === 1, { spare, zooms });
    await drag(pad, wide ? -900 : -300, -900);
    const inside = await phone.evaluate(() => {
      const [a, b] = ['#pad', '#placing'].map((s) => document.querySelector(s).getBoundingClientRect());
      return a.left >= 0 && a.top >= 0 && a.right <= innerWidth && a.bottom <= innerHeight
        && !(a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1);
    });
    check(`${name}: 화면 밖이나 위쪽 표시 위로는 나가지 않는다`, inside);
    await phone.tap('#place-done');
    check(`${name}: 완료하면 설정으로 돌아온다`, await phone.isVisible('#start') && !await phone.isVisible('#placing'));

    await ready();
    const kept = near(await at(jump), large);
    await phone.tap('#start');
    await touch('touchStart', await at(jump));
    await wait(120);
    const pressed = await phone.evaluate(() => [...__viewer.input.held.keys()].join());
    await touch('touchEnd');
    check(`${name}: 다시 열어도 그대로이고 옮긴 자리에서 눌린다`, kept && pressed === 'jump' && near(await at(jump), large), { kept, pressed });
    await phone.tap('#pause');
    await shot('play');
    await phone.tap('#pause');

    await phone.tap('#mode-bot');
    await open();
    check(`${name}: 관전하다가도 버튼이 보인다`, await phone.isVisible(jump) && await phone.isVisible(pad));
    await phone.tap('#placing .reset');
    const back = near(await at(jump), home[0]) && near(await at(pad), home[1]);
    await phone.tap('#placing .reset');
    const undone = near(await at(jump), large);
    await phone.tap('#placing .reset');
    await phone.tap('#place-done');
    await phone.tap('#resume');
    await phone.tap('#mode-manual');
    await wait(80);
    check(`${name}: 기본값으로 돌리고, 되돌릴 수 있다`, back && undone && near(await at(jump), home[0]) && JSON.stringify(await room()) === JSON.stringify(roomBefore), { back, undone });

    // 아델의 작은 칸: 쪽을 넘겨서도 두 칸을 바꾼다
    await phone.tap('#open-settings');
    await phone.tap('#jobs button[value="adele"]');
    await open();
    const spots = () => phone.$$eval('.slots .slot', (all) => all.map((e) => e.dataset.id));
    const before = await spots();
    const seen = await phone.locator('.slots .slot:not([hidden])').count();
    await phone.tap(`.slots .slot[data-id="${before[0]}"]`);
    await phone.tap('.slots .more');
    await phone.tap(`.slots .slot[data-id="${before[seen]}"]`);
    const after = await spots();
    await phone.tap('#place-done');
    await ready();
    const swapped = after[0] === before[seen] && after[seen] === before[0] && after.length === before.length && new Set(after).size === before.length;
    check(`${name}: 작은 칸 두 개를 바꾸고 기억한다`, swapped && (await spots()).join() === after.join(), after.slice(0, seen + 1));

    // 전체 화면에서는 양옆의 버튼이 조금 안쪽에 있다
    if (wide && !turned) {
      await phone.tap('#jobs button[value="basic"]');
      await phone.tap('#start');
      const edges = () => phone.evaluate(() => {
        const [a, b] = ['#pad', '.actions-pad .slot'].map((s) => document.querySelector(s).getBoundingClientRect());
        return [a.left, innerWidth - b.right].map(Math.round);
      });
      const normal = await edges();
      await phone.tap('#fullscreen');
      await wait(250);
      const full = await edges();
      const on = await phone.evaluate(() => document.fullscreenElement !== null);
      await shot('full');
      await phone.tap('#fullscreen');
      await wait(250);
      check(`${name}: 전체 화면에서만 양옆의 버튼이 안쪽에 있다`, on && full.every((v, i) => v - normal[i] === 32) && (await edges()).join() === normal.join(), { on, normal, full });
    }
    await context.close();
  }));
}

/** 휴대전화에서도 관전할 때 배속을 고르고, 설정에서 개발자 정보를 켤 수 있다. */
async function tools(phone, name, inside) {
  const { width, height } = phone.viewportSize();
  const shot = (what) => shots && phone.screenshot({ path: join(shots, `mobile_${width}x${height}_${what}.png`) });
  const parts = '.bar, #game, #modes button, .commands button';
  const off = !await phone.isVisible('#speeds') && !await phone.isVisible('#debug-panel');
  await phone.tap('#mode-bot');
  await phone.tap('#speeds button >> nth=3');
  await wait(80);
  check(`${name}: 관전할 때 배속을 고른다`, off && await phone.evaluate(() => __viewer.state.speed) === 2 && await inside(parts));
  await shot('speed');
  await phone.tap('#open-settings');
  await phone.tap('#debug');
  await phone.tap('#resume');
  await wait(80);
  check(`${name}: 개발자 정보를 켠다`, await phone.isVisible('#debug-panel') && await phone.isVisible('#step') && await inside(parts));
  const covers = await phone.evaluate(() => {
    const [a, b] = ['.fight', '#debug-panel'].map((q) => document.querySelector(q).getBoundingClientRect());
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  });
  check(`${name}: 개발자 정보가 남은 시간과 해골을 가리지 않는다`, !covers);
  await shot('debug');
  await phone.tap('#mode-manual');
  await wait(80);
  check(`${name}: 개발자 정보를 켜면 직접 플레이에서도 배속을 고른다`, await phone.isVisible('#speeds') && await inside(`${parts}, .pad, .slot`));
  await shot('debug_manual');
  await phone.tap('#open-settings');
  await phone.tap('#debug');
  await phone.tap('#start');
  await wait(80);
}

/** 고른 방향이 아직 없을 때만 정해 둔다. */
const facing = (context, way) => context.addInitScript((way) => {
  if (localStorage.getItem('facing') === null) localStorage.setItem('facing', way);
}, way);

/** 휴대전화를 세워 들고 처음 열면 전투는 가로, 도감은 세로다. */
async function firstLook() {
  const context = await browser.newContext({ locale: 'ko-KR', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const phone = await context.newPage();
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(url);
  await phone.waitForFunction('window.__viewer');
  const look = () => phone.evaluate(() => [document.body.classList.contains('turned'), document.body.clientWidth > innerWidth]);
  const game = await look();
  await phone.tap('#open-guide');
  await phone.waitForFunction('window.__guide');
  check('휴대전화에서 처음 열면 전투는 가로, 도감은 세로다', String([game, await look()]) === 'true,true,false,false', game);
  await context.close();
}

/** 회전 버튼은 기기를 돌리지 않아도 가로와 세로를 바꾼다. */
async function turning(phone, context, name, inside) {
  const { width, height } = phone.viewportSize();
  const look = () => phone.evaluate(() => {
    const game = document.getElementById('game');
    const { classList: c, clientWidth: w, clientHeight: h } = document.body;
    return { turned: c.contains('turned'), wide: w > h, covers: hides(), fills: game.clientWidth === w && game.clientHeight === h };
  });
  const parts = '.pad, .slot, .bar, #game, #modes button, .commands button';
  await phone.tap('.commands .turn');
  await wait(80);
  let now = await look();
  check(`${name}: 회전하면 가로와 세로가 바뀐다`, now.turned && now.wide === (width < height) && now.fills && !now.covers.length && await inside(parts), now);
  if (shots) await phone.screenshot({ path: join(shots, `mobile_${width}x${height}_turned.png`) });
  await phone.tap('#open-settings');
  check(`${name}: 회전한 채 설정이 다 보인다`, await inside('#settings .card, #start, #settings .turn'));
  await phone.tap('#start');
  if (name === '가로' || name === '세로') await fingers(phone, context, `${name} 회전`, true);

  // 기기를 실제로 돌리면 두 번 돌지 않는다
  await phone.setViewportSize({ width: height, height: width });
  await wait(80);
  now = await look();
  check(`${name}: 기기를 같은 쪽으로 돌리면 풀린다`, !now.turned && await inside(parts), now);
  await phone.setViewportSize({ width, height });
  await wait(80);
  await phone.tap('.commands .turn');
  await wait(80);
  now = await look();
  check(`${name}: 다시 누르면 돌아온다`, !now.turned && now.wide === (width > height) && await inside(parts), now);
}

/** 손가락으로는 멈춘 동안 버튼을 누르면 설명이 전투 화면 안에 나온다. */
async function fingerTips(phone, name) {
  const tip = phone.locator('#skill-tip');
  const id = await phone.getAttribute('.actions-pad .slot', 'data-id');
  await phone.tap(`.slot[data-id="${id}"]`);
  const look = await phone.evaluate(() => {
    const [t, g] = ['skill-tip', 'game'].map((k) => document.getElementById(k).getBoundingClientRect());
    const el = document.getElementById('skill-tip');
    return {
      inside: t.width > 0 && t.left >= g.left - 1 && t.right <= g.right + 1 && t.top >= g.top - 1 && t.bottom <= g.bottom + 1,
      fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      idle: __viewer.state.snap.player.act === null,
    };
  });
  check(`${name}: 멈춘 동안 버튼을 누르면 설명이 전투 화면 안에 나온다`, look.inside && look.fits, look);
  if (shots) await phone.screenshot({ path: join(shots, `mobile_${name}_tip.png`) });
  await phone.tap('.slot[data-id="jump"]');
  const jump = await phone.textContent('.tip-name') === '점프' && !await phone.isVisible('#skill-tip a');
  await phone.tap('#boss-name', { force: true });
  const outside = !await tip.isVisible();
  await phone.tap(`.slot[data-id="${id}"]`);
  await phone.tap('#pause');
  await wait(120);
  const resumed = !await tip.isVisible() && await phone.evaluate(() => __viewer.state.snap.player.act === null && __viewer.state.snap.player.grounded);
  check(`${name}: 설명은 바깥을 누르거나 계속하면 닫히고, 누른 스킬은 나가지 않는다`, jump && outside && resumed, { jump, outside, resumed });
  await phone.tap(`.slot[data-id="${id}"]`);
  check(`${name}: 싸우는 동안에는 설명이 나오지 않는다`, !await tip.isVisible());
  await phone.tap('#pause');
}

async function fingers(phone, context, name, turned = false) {
  await phone.tap('#pause');
  await fingerTips(phone, name);
  // 멈춘 채 버튼을 누르며 진행하려면 개발자 정보가 켜져 있어야 한다
  const debug = (on) => phone.evaluate((v) => { const box = document.getElementById('debug'); if (box.checked !== v) box.click(); }, on);
  await debug(true);
  const cdp = await context.newCDPSession(phone);
  // 돌려 놓은 페이지의 오른쪽은 기기의 아래쪽이다
  const center = (selector, x = 0, y = 0, [dx, dy] = turned ? [-y, x] : [x, y]) => phone.evaluate(([s, x, y]) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.left + r.width * (0.5 + x), y: r.top + r.height * (0.5 + y) };
  }, [selector, dx, dy]);
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ ...p, id })) });
  const go = (n) => phone.evaluate((k) => { __viewer.step(k); return __viewer.state.snap; }, n);
  const begin = () => phone.evaluate(() => { __viewer.reset(7); __viewer.step(2); return __viewer.state.snap; });

  let from = await begin();
  const [right, left, up] = [await center('#pad', 0.35), await center('#pad', -0.35), await center('#pad', 0, -0.35)];
  const attack = await center('.slot[data-id="attack"]');
  await touch('touchStart', right);
  let s = await go(20);
  check(`${name}: 패드로 걷는다`, s.player.x > from.player.x + 20, s.player.x - from.player.x);
  await touch('touchMove', left);
  const back = await go(20);
  check(`${name}: 떼지 않고 반대로 돌아선다`, back.player.x < s.player.x && back.player.facing === -1);
  await touch('touchStart', left, attack);
  s = await go(6);
  check(`${name}: 움직이며 공격한다`, s.player.act !== null);
  await touch('touchEnd');
  await go(40);
  check(`${name}: 떼면 멈춘다`, (await go(5)).player.act === null && (await go(5)).player.vx === 0);

  from = await begin();
  const jump = await center('.slot[data-id="jump"]');
  await touch('touchStart', jump);
  s = await go(12);
  check(`${name}: 점프 버튼`, s.player.y > 10, s.player.y);
  await touch('touchEnd');
  const single = s.player.vy;
  await go(1);
  await touch('touchStart', up);
  await touch('touchStart', up, jump);
  s = await go(2);
  check(`${name}: 위 + 점프로 윗점프`, s.player.vy > single, [single, s.player.vy]);
  await touch('touchEnd');

  // 버튼 사이의 틈, 옆 버튼으로 미끄러지기, 대각선 아래
  await begin();
  const held = () => phone.evaluate(() => [...__viewer.input.held.keys()].join());
  const guard = await center('.slot[data-id="guard"]');
  await touch('touchStart', { x: (attack.x + jump.x) / 2, y: (attack.y + jump.y) / 2 });
  const gap = await held();
  await touch('touchEnd');
  await go(2);
  await touch('touchStart', attack);
  await touch('touchMove', jump);
  await go(1);
  const slid = await held();
  await touch('touchMove', guard);
  const kept = await held();
  await touch('touchEnd');
  await go(2);
  check(`${name}: 틈을 눌러도 받고, 미끄러지면 옆 버튼으로 바뀌고, 무적은 미끄러져서 나가지 않는다`, ['attack', 'jump'].includes(gap) && slid === 'jump' && kept === 'jump', { gap, slid, kept });
  await touch('touchStart', await center('#pad', 0.3, 0.3));
  const slope = await held();
  await touch('touchEnd');
  check(`${name}: 대각선 아래로는 걷기만 한다`, slope === 'right', slope);
  const room = await phone.evaluate(() => {
    const [a, b] = ['#handover', '.slot[data-id="jump"]'].map((s) => document.querySelector(s).getBoundingClientRect());
    return Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
  });
  check(`${name}: AI에게 맡기는 단추가 점프와 떨어져 있다`, room >= 24, room);

  await debug(false);

  // 개발자 정보를 켜면 멈춘 동안에도 누를 수 있으므로 끄고 본다
  const pause = (on) => phone.evaluate((v) => { if (__viewer.state.paused !== v) document.getElementById('pause').click(); }, on);
  await pause(false);
  await touch('touchStart', attack);
  await wait(100); // 누른 입력이 한 틱은 지나야 한다
  const pressed = await held();
  await pause(true);
  await touch('touchMove', jump);
  const paused = await held();
  await touch('touchEnd');
  await pause(false);
  await wait(100);
  check(`${name}: 멈춘 동안 미끄러져도 새 버튼이 눌리지 않는다`, pressed === 'attack' && !paused.includes('jump') && await held() === '', { pressed, paused });

  // 관전하면 버튼을 치우고 전투를 키운다
  const area = () => phone.evaluate(() => { const r = document.getElementById('game').getBoundingClientRect(); return r.width * r.height; });
  const before = await area();
  await phone.tap('#handover');
  await wait(100);
  check(`${name}: AI에게 넘기면 전투가 커진다`, await phone.evaluate(() => __viewer.state.mode) === 'ai' && !await phone.isVisible('#pad') && await area() >= before);
  const log = await phone.waitForFunction(() => {
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    const [h, game, bar, button] = ['history', 'game', 'skulls', 'handover'].map(box);
    const apart = (a, b) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
    return h.height > 0 && { inside: h.left >= game.left && h.right <= game.right && h.top >= game.top && h.bottom <= game.bottom, apart: apart(h, bar) && apart(h, button) };
  }).then((v) => v.jsonValue());
  check(`${name}: 최근 행동이 다른 정보를 가리지 않는다`, log.inside && log.apart, log);
  if (shots) await phone.screenshot({ path: join(shots, `mobile_${name}_watch.png`) });
  await phone.tap('#handover');
  check(`${name}: 다시 넘겨받는다`, await phone.evaluate(() => __viewer.state.mode) === 'manual' && await phone.isVisible('#pad'));
}

/** 스킬 칸의 설명. 싸우는 동안에는 옆 칸들 자리에, 멈춘 동안에는 칸 위에 나온다. */
async function skillTips() {
  const tip = page.locator('#skill-tip');
  const slot = (id) => page.locator(`#slots .slot[data-id="${id}"]`);
  const text = (part) => page.textContent(`#skill-tip .tip-${part}`);
  const away = () => page.mouse.move(640, 200);
  const pause = async (on) => { if (await page.evaluate(() => __viewer.state.paused) !== on) await key.press('p'); };
  const box = () => page.evaluate(() => {
    const el = document.getElementById('skill-tip');
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return { left, right, top, bottom, fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight };
  });
  /** 보스에게 죽지 않게 새 전투를 이어서 한다 */
  const fight = async () => { await away(); await page.evaluate(() => __viewer.reset(7)); await pause(false); };

  for (const [width, height] of [[1280, 720], [1024, 700], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await wait(100);
    await fight();
    const bad = [];
    const ids = await page.evaluate(() => [...document.querySelectorAll('#slots .slot:not([data-id="interact"])')].map((e) => e.dataset.id));
    for (const id of ids) {
      await slot(id).hover();
      await tip.waitFor({ timeout: 2000 }).catch(() => {});
      const b = await box();
      const row = await slot(id).locator('..').boundingBox();
      // 바닥은 전투 화면의 아래에서 1/10 자리에 있다
      const floor = await page.evaluate(() => { const g = document.getElementById('game').getBoundingClientRect(); return g.bottom - g.height * 0.1; });
      const covers = b.left < row.x + row.width && b.right > row.x && b.bottom > row.y && b.top < row.y + row.height;
      if (!b.fits || covers || b.top < floor || b.right > width || b.bottom > height || !await text('line')) bad.push({ id, floor, covers, ...b });
    }
    check(`칸 설명 ${width}x${height}: 싸우는 동안 바닥과 그 칸들을 가리지 않는다`, ids.length > 20 && !bad.length, bad.slice(0, 2));
    await shot(`tip_fight_${width}`);

    await away();
    await pause(true);
    const wrong = [];
    for (const id of ids) {
      await slot(id).hover();
      await page.waitForFunction((k) => document.querySelector(`.slot[data-id="${k}"]`).hasAttribute('aria-describedby'), id, { timeout: 2000 }).catch(() => {});
      const b = await box();
      const row = await slot(id).locator('..').boundingBox();
      const href = await page.getAttribute('#skill-tip a', 'href');
      if (!b.fits || b.left < 15.5 || b.right > width - 15.5 || b.top < 0 || b.bottom > row.y || !await text('more') || href !== `jobs.html#adele/${id}`) wrong.push({ id, href, ...b });
    }
    check(`칸 설명 ${width}x${height}: 멈추면 칸 위에 자세히 나온다`, !wrong.length, wrong.slice(0, 2));
    await shot(`tip_paused_${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await wait(100);

  await fight();
  await slot('divide').hover();
  await wait(100);
  const early = await tip.isVisible();
  await tip.waitFor();
  await slot('ruin').hover();
  const swapped = await text('name') === '루인' && await text('cooldown') === '쿨타임 51.4초';
  await away();
  check('칸 설명: 머물면 뜨고 옆 칸으로 가면 바로 바뀌고 벗어나면 사라진다', !early && swapped && !await tip.isVisible(), { early, swapped });
  await slot('erda_nova').hover();
  await tip.waitFor();
  check('칸 설명: 충전식 스킬은 충전 시간을 적는다', await text('cooldown') === '89초마다 충전, 최대 2번', await text('cooldown'));
  await slot('divide').hover();
  await page.mouse.down();
  await page.mouse.up();
  await wait(500);
  check('칸 설명: 싸우는 동안 누르면 사라진다', !await tip.isVisible());

  // 멈춰 있을 때 누른 칸
  await fight();
  await pause(true);
  await page.evaluate(() => { sent.length = 0; });
  await slot('divide').hover();
  await page.mouse.down();
  await wait(60);
  await page.mouse.up();
  await tip.waitFor();
  await page.locator('#skill-tip a').hover();
  await wait(450);
  check('칸 설명: 멈춘 동안에는 설명으로 옮겨 갈 수 있다', await tip.isVisible());
  await key.press('Escape');
  const escaped = !await tip.isVisible() && !await page.isVisible('#settings');
  await key.press('Escape');
  const opened = await page.isVisible('#settings');
  await key.press('Escape');
  check('Esc로 설정을 열고 닫는다', opened && !await page.isVisible('#settings'));
  const labels = await page.$$eval('.commands [data-key]', (all) => all.filter((e) => e.offsetWidth).map((e) => `${e.id} ${e.dataset.key}`));
  check('오른쪽 위 버튼에 단축키를 적는다', String(labels) === 'pause P,restart Enter,open-settings Esc', labels);
  await pause(true);
  await slot('ruin').hover();
  await tip.waitFor();
  await pause(false);
  const resumed = !await tip.isVisible();
  await wait(200);
  const cast = await page.evaluate(() => [sent.length, sent.filter((x) => x[3] >= 0).length]);
  check('멈춰 있을 때 누른 칸은 계속해도 나가지 않는다', cast[0] > 0 && cast[1] === 0, cast);
  await pause(true);
  await away();
  await slot('ruin').hover();
  await tip.waitFor();
  await page.click('#open-settings');
  const covered = !await tip.isVisible();
  await page.click('#cut-presets button[value="0,0"]');
  await page.click('#start');
  await slot('ruin').hover();
  await tip.waitFor();
  check('칸 설명: 쿨타임이 쿨감 설정을 따른다', await text('cooldown') === '쿨타임 60초', await text('cooldown'));
  await key.press('Enter');
  await key.press('Enter');
  check('칸 설명: Esc, 계속하기, 설정, 새 전투에서 닫힌다', escaped && resumed && covered && !await tip.isVisible(), { escaped, resumed, covered });
  await page.click('#open-settings');
  await page.click('#cut-presets button[value="6,5"]');
  await page.click('#start');

  // 키보드로는 멈춘 동안에만 칸을 고른다
  const tabs = () => page.evaluate(() => [...new Set([...document.querySelectorAll('#slots .slot')].map((e) => e.tabIndex))].join());
  const fighting = await tabs();
  await pause(true);
  const paused = await tabs();
  await away();
  await page.evaluate(() => document.getElementById('open-settings').focus());
  for (let i = 0; i < 12 && !await tip.isVisible(); i++) await key.press('Tab');
  const first = await text('name');
  await key.press('Tab');
  const second = await text('name');
  const label = await page.evaluate(() => [document.activeElement.getAttribute('aria-label'), document.activeElement.getAttribute('aria-describedby'), document.activeElement.title].join('|'));
  await key.press('Enter');
  const link = await page.evaluate(() => document.activeElement.closest('#skill-tip') !== null);
  await key.press('Escape');
  const back = await page.evaluate(() => document.activeElement.dataset.id) === 'burst' && !await tip.isVisible();
  check('칸 설명: 멈춘 동안 Tab으로 고른다', fighting === '-1' && paused === '0' && first === '디바이드 VI' && second === '극딜 시퀀스' && link && back, { fighting, paused, first, second, link, back });
  check('칸 이름과 키를 읽어 준다', label === '극딜 시퀀스, V|skill-tip-text|', label);
  await key.press('p');
  await key.press('Space');
  await wait(100);
  check('칸을 고른 채 계속해도 Space로 뛴다', !(await snap()).player.grounded && await tabs() === '-1');
  await pause(true);
  const taken = await page.evaluate(() => ['#skill-tip a', '#open-jobs', '#open-guide'].filter((at) => {
    const e = new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', bubbles: true, cancelable: true });
    document.querySelector(at).dispatchEvent(e);
    return e.defaultPrevented;
  }));
  check('링크에서 누른 Enter는 게임이 가로채지 않는다', taken.length === 0, taken);
}

/** 싸우던 상황을 그대로 AI와 주고받는다. */
async function handover() {
  await page.click('#mode-manual');
  // 앞 점검이 기본 캐릭터로 끝나도 배우지 않은 직업에서 시작한다
  await page.click('#open-settings');
  await page.click('#jobs button[value="adele"]');
  await page.click('#start');
  await key.press('p');
  await fresh();
  await page.evaluate(() => __viewer.sim.set_damage_mult(1));
  check('배우지 않은 직업에서는 교대 버튼이 없다', !await page.isVisible('#handover'));
  await page.click('#open-settings');
  await page.click('#jobs button[value="basic"]');
  await page.click('#mult-presets button[value="1"]');
  await page.click('#start');
  await page.waitForSelector('#handover');
  await key.press('p');
  const mine = await step(300);
  await page.click('#mode-ai');
  let s = await snap();
  check('배율이 달라도 싸우던 전투를 그대로 넘긴다', s.frame === mine.frame && s.boss.hp === mine.boss.hp && await page.evaluate(() => __viewer.sim.damage_mult()) === 1);
  check('넘겼다고 알린다', (await page.innerText('#notice')).includes('이 상황에서 이어서'));
  await shot('handover');
  await key.press('Digit0');
  await wait(100);
  s = await snap();
  check('키로 넘겨받으면 바로 이어진다', await page.evaluate(() => `${__viewer.state.mode},${__viewer.state.paused}`) === 'manual,false' && s.frame >= mine.frame && s.frame < mine.frame + 60, s.frame - mine.frame);
  await key.press('p');
  await page.click('#open-settings');
  check('설정을 여는 동안에는 숨긴다', !await page.isVisible('#handover'));
  await page.click('#jobs button[value="adele"]');
  await page.click('#start');
  await key.press('p');
}

async function modesAndButtons() {
  await fresh();
  await page.evaluate(() => { sent.length = 0; });
  await page.click('#mode-bot');
  const a = await step(120);
  const sentByBot = await page.evaluate(() => sent.length);
  check('관전 모드에서 봇이 움직인다', a.boss.hp < a.boss_max_hp && sentByBot === 0, `보스 HP ${a.boss.hp.toFixed(0)}/${a.boss_max_hp}`);
  const speeds = () => page.evaluate(() => [!document.getElementById('speeds').hidden, __viewer.state.speed]);
  const watching = await speeds();
  await page.click('#speeds button >> nth=3');
  const fast = await speeds();
  check('관전할 때는 배속을 고를 수 있다', String([watching, fast]) === 'true,1,true,2' && !await page.isVisible('#step'), [watching, fast]);
  await page.click('#mode-manual');
  check('직접 플레이하면 배속 버튼이 사라지고 원래 속도가 된다', String(await speeds()) === 'false,1', await speeds());
  await step(10);
  check('직접 플레이로 돌아온다', await page.evaluate(() => sent.length) === 10);

  await key.press('Backquote');
  await wait(50);
  check('개발자 정보', await page.isVisible('#step') && await page.isVisible('#speeds') && (await page.innerText('#debug-panel')).includes('DPS'));
  await shot('debug');
  await key.press('p'); // 재개
  for (const [i, speed] of [0.25, 0.5, 1, 2].entries()) {
    await fresh();
    await page.click(`#speeds button >> nth=${i}`);
    const rate = await page.evaluate(async () => {
      const t0 = performance.now();
      const f0 = __viewer.state.snap.frame;
      await new Promise((r) => setTimeout(r, 1500));
      return ((__viewer.state.snap.frame - f0) * 1000) / (performance.now() - t0);
    });
    check(`속도 ${speed}x`, Math.abs(rate - 60 * speed) < 6 * Math.max(1, speed), `${rate.toFixed(1)}틱/초`);
  }
  await page.click('#speeds button >> nth=2');

  const seed = await page.evaluate(() => __viewer.state.seed);
  await key.press('Enter');
  await wait(100);
  check('전투 중 Enter 한 번으로는 다시 시작하지 않는다',
    await page.evaluate(() => __viewer.state.seed) === seed && await page.isVisible('#restart-badge'));
  await key.press('Enter');
  await wait(100);
  const s = await page.evaluate(() => [__viewer.state.seed, __viewer.state.snap.frame]);
  check('다시 시작', s[0] === seed + 1 && s[1] < 30, s);
  await key.press('p');

  await key.press('Backquote');
  await wait(50);
  check('개발자 정보를 끈다', !await page.isVisible('#debug-panel') && !await page.isVisible('#step') && !await page.isVisible('#speeds'));
}

/** 상황별 화면. 디버그를 켠 채로 찍는다. */
async function situations() {
  await key.press('Backquote');
  const wave = (id) => `bossDef.patterns[s.boss.actor.pattern].id === '${id}' && s.boss.actor.phase === 'active' && s.zones.some((z) => z && z.frames_to_hit === 0)`;
  const wanted = {
    attack_warning: "s.zones.some((z) => z && z.frames_to_hit > 5 && z.frames_to_hit < 15)",
    green_wave: wave('green_wave'),
    purple_wave: wave('purple_wave'),
    threads_warning: "s.gimmick.threads.some((t) => t && t.delay > 5 && t.delay < 15)",
    threads: "s.gimmick.threads.some((t) => t && t.delay === 0)",
    lotus: "s.minions.some((m) => m && bossDef.minions[m.kind].id === 'necro_lotus' && m.actor.phase === 'active')",
    tied_by_thread: 's.player.sealed && s.player.stun > 20 && s.player.stun < 70',
    tied_by_soul: '!s.player.sealed && s.player.stun > 100 && s.player.stun < 200',
    tied_release: 's.player.sealed && s.player.stun === 5',
    damien: "s.minions.some((m) => m && bossDef.minions[m.kind].id === 'necro_damien' && m.actor.phase === 'active')",
  };
  // 봇은 회피하지 않아 오래 못 버티므로, 후반 페이즈까지 가도록 데미지 배율을 올린다
  await page.evaluate(() => __viewer.sim.set_damage_mult(6));
  for (const [name, condition] of Object.entries(wanted)) {
    const seed = await botUntil(condition, Array.from({ length: 100 }, (_, i) => i + 1));
    if (seed === null) {
      console.log('건너뜀', name, '봇 전투 100번에서 나오지 않음');
      continue;
    }
    check(`상황 ${name}`, true, `시드 ${seed}`);
    await shot(`${name}_debug`);
    await key.press('Backquote');
    await wait(50);
    await shot(name);
    await key.press('Backquote');
    await wait(50);
  }
  await page.evaluate(() => __viewer.sim.set_damage_mult(1));
}

async function drawTime() {
  for (const [width, height] of [[1280, 720], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.click('#mode-bot');
    await fresh();
    await wait(100);
    // 화면에 실제로 내보내면서 재야 캔버스 작업이 쌓이지 않는다
    const t = await page.evaluate(async () => {
      const draws = [];
      const ticks = [];
      while (draws.length < 600 && __viewer.state.snap.outcome === 'running') {
        await new Promise(requestAnimationFrame);
        const t0 = performance.now();
        __viewer.step(1);
        const t1 = performance.now();
        __viewer.step(0); // 그리기만
        draws.push(performance.now() - t1);
        ticks.push(t1 - t0);
      }
      const stats = (list) => {
        list.sort((a, b) => a - b);
        const at = (q) => +list[Math.floor((list.length - 1) * q)].toFixed(2);
        return { median: at(0.5), p95: at(0.95), max: at(1) };
      };
      return { frames: draws.length, drawMs: stats(draws), tickAndDrawMs: stats(ticks) };
    });
    check(`그리기 시간 ${width}x${height}`, t.tickAndDrawMs.p95 < 16, t);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

async function extremeMode() {
  await page.click('#mode-manual');
  await page.click('#open-settings');
  const pressed = () => page.innerText('#levels button[aria-pressed="true"]');
  const poison = () => page.evaluate(() => JSON.parse(__viewer.sim.boss_json()).mist.damage_per_second);
  const [level, normal] = [await pressed(), await poison()];
  await page.click('#levels button[value="extreme"]');
  check('익스트림을 고르면 독 피해가 3배다', level === '하드' && await pressed() === '익스트림' && Math.abs(await poison() / normal - 3) < 1e-6);
  check('보스 이름 앞에 난이도를 적는다', (await page.textContent('.boss-title')).trim().startsWith('익스트림'));
  await shot('extreme');
  await page.click('#levels button[value="hard"]');
  check('하드로 되돌리면 원래 피해다', await pressed() === '하드' && await poison() === normal);

  await page.click('#jobs button[value="basic"]');
  await page.click('#levels button[value="easy"]');
  const easy = await page.evaluate(() => {
    const { sim } = __viewer;
    const [boss, skills] = [JSON.parse(sim.boss_json()), JSON.parse(sim.class_json()).skills];
    return { mist: boss.mist, touch: boss.minions[0].downed_touch_damage, guard: sim.full_cooldowns()[skills.findIndex((s) => s.id === 'guard')] };
  });
  check('이지는 안개와 쓰러진 잔영의 피해가 없고 무적이 10초다', await pressed() === '이지' && !easy.mist && easy.touch === 0 && easy.guard === 600, easy);
  check('이지도 보스 이름 앞에 적는다', (await page.textContent('.boss-title')).trim().startsWith('이지'));
  await page.click('#mult-presets button[value="1.1"]');
  await page.click('#watch-ai');
  await wait(100);
  check('이지 1.1배는 AI가 자주 진다고 알리지 않는다', !(await page.textContent('#notice')).includes('자주 집니다'));
  await page.click('#open-settings');
  await page.click('#mult-presets button[value="1.5"]');
  await page.click('#mode-manual');
  check('이지에서는 예상 승률을 적지 않는다', await page.isHidden('#win'));
  await shot('easy');
  await loading('basic');
  check('고른 난이도는 새로 열어도 남는다', await pressed() === '이지');
  // 이지로 연 화면에서 하드로 바꿔도 안개를 그릴 수 있어야 한다
  await page.click('#levels button[value="hard"]');
  await page.click('#start');
  await key.press('p');
  await fresh();
  const misty = await page.evaluate(() => {
    for (let i = 0; i < 700; i += 10) {
      __viewer.step(10);
      if (__viewer.state.snap.mists.some(Boolean)) return true;
    }
    return false;
  });
  await wait(100);
  check('이지에서 하드로 바꾸면 안개가 나온다', misty && errors.length === 0, errors);
  await page.click('#open-settings');
  await page.click('#jobs button[value="adele"]');
  await page.click('#start');
  await key.press('p');
}

async function damageMult() {
  await page.click('#mode-bot');
  const dealt = async (mult) => {
    await page.evaluate((m) => __viewer.sim.set_damage_mult(m), mult);
    await fresh();
    const s = await step(60);
    return s.boss_max_hp - s.boss.hp;
  };
  const [once, twice] = [await dealt(1), await dealt(2)];
  check('배율 2는 피해 2배', once > 0 && Math.abs(twice / once - 2) < 1e-6, `${once} → ${twice}`);
  check('보스 이름 뒤에 배율을 적는다', await page.textContent('#battle-mult') === '2배');
  await page.evaluate(() => __viewer.sim.set_damage_mult(1));
}

async function result() {
  await page.click('#mode-bot');
  await fresh();
  const s = await page.evaluate(() => {
    while (__viewer.state.snap.outcome === 'running') __viewer.step(200);
    return __viewer.state.snap;
  });
  await wait(100);
  check('패배 후 결과 화면', s.outcome !== 'clear' && await page.isVisible('#result'), `${s.outcome}, 프레임 ${s.frame}`);
  await shot('result');
  check('결과 화면에서 패턴 도감으로 갈 수 있다', await page.isVisible('#result-guide') && (await page.getAttribute('#result-guide', 'href')) === 'patterns.html');
  await page.click('#result-restart');
  await wait(100);
  check('결과 화면에서 다시 시작', (await snap()).frame < 30 && !await page.isVisible('#result'));
}

/** 패턴 도감: 첫 화면에서 들어가 모든 패턴을 눌러 본다. */
async function patternGuide() {
  const guide = (f, arg) => page.evaluate(f, arg);
  await page.goto(url);
  await page.waitForFunction('window.__viewer', null, { timeout: 10000 });
  await page.click('#open-guide');
  await page.waitForFunction('window.__guide', null, { timeout: 10000 });
  await wait(300);
  const first = await guide(() => {
    return {
      picture: document.getElementById('picture').naturalWidth, scene: document.querySelector('.screen').getBoundingClientRect().width,
      links: [...document.querySelectorAll('#overview [data-hash]')].map((b) => b.dataset.hash),
      ids: [...document.querySelectorAll('#list [data-hash]')].map((b) => b.dataset.hash),
      phases: document.querySelectorAll('#new-patterns > div').length,
      states: [...document.querySelectorAll('.flow .state')].map((el) => ['green', 'red', 'lost', 'lit'].map((k) => el.querySelectorAll(`.${k}`).length).join('')),
    };
  });
  check('도감: 첫 화면에 그림과 규칙이 나온다', first.picture > 0 && first.scene === 0 && first.phases === 4, `${first.picture}px`);
  check('도감: 해골과 촛불이 규칙대로 바뀐다', first.states.join() === '4101,2303,5000,2030', first.states);
  check('도감: 첫 화면의 링크가 모두 있는 패턴이다', first.links.every((id) => first.ids.includes(id)) && first.ids.every((id) => first.links.includes(id)));
  await page.click('.flow [data-hash="altar"]');
  await wait(60);
  check('도감: 첫 화면에서 패턴으로 간다', await page.textContent('#name') === '제단' && await page.isHidden('#overview'));
  await page.goBack();
  await wait(60);
  check('도감: 첫 화면으로 돌아온다', await page.isVisible('#overview') && await page.isHidden('#name'));
  await key.press('ArrowRight');
  await wait(60);
  check('도감: 첫 화면 다음은 첫 패턴이다', await page.textContent('#name') === '전방 베기');
  const t0 = await guide(() => __guide.state.t);
  await wait(400);
  check('도감: 저절로 재생된다', await guide(() => __guide.state.t) > t0);

  const names = await page.$$eval('#list button', (list) => list.map((b) => b.textContent));
  const bad = [];
  for (const name of names) {
    await page.click(`#list button:text-is("${name}")`);
    await wait(60);
    const now = await guide(() => ({
      name: document.getElementById('name').textContent,
      current: document.querySelector('#list [aria-current]').textContent,
      dodge: document.querySelectorAll('#dodge li').length,
      facts: document.querySelectorAll('#facts dd').length,
      stages: document.querySelectorAll('#stages button').length,
      fits: [...document.querySelectorAll('#stages button')].every((b) => b.scrollWidth <= b.clientWidth + 1),
    }));
    if (now.name !== name || now.current !== name || !now.dodge || !now.facts || now.stages < 2 || !now.fits) bad.push(now);
  }
  check('도감: 이름을 누르면 그 패턴이 나온다', names.length >= 15 && bad.length === 0, bad.length ? bad : `${names.length}개`);

  await page.click('#list button:text-is("초록 뼈 파동")');
  await page.click('#plays .hit');
  await guide(() => { __guide.setPaused(true); __guide.seek(170); __guide.draw(); });
  check('도감: 맞는 모습에서는 HP가 줄어든다', await page.textContent('#hp-text') === '내 HP 50%', await page.textContent('#hp-text'));
  await shot('guide_hit');
  await page.click('#plays .dodge');
  await guide(() => { __guide.seek(170); __guide.draw(); });
  check('도감: 피하는 모습에서는 그대로다', await page.textContent('#hp-text') === '내 HP 100%', await page.textContent('#hp-text'));
  await page.click('#stages button:nth-child(2)');
  check('도감: 단계를 누르면 그 순간으로 간다', await guide(() => __guide.state.t === __guide.state.snap.boss.actor.timer || __guide.state.snap.boss.actor.phase === 'active'));
  await page.click('#big-play');
  check('도감: 재생 단추', await guide(() => !__guide.state.paused));
  await page.focus('#name');
  await key.press('ArrowRight');
  await wait(60);
  check('도감: 화살표로 다음 패턴', await page.textContent('#name') === '보라 뼈 파동', await page.textContent('#name'));
  await page.goBack();
  await wait(60);
  check('도감: 뒤로 가기', await page.textContent('#name') === '초록 뼈 파동');

  await page.setViewportSize({ width: 390, height: 844 });
  await wait(100);
  const wide = await guide(() => document.documentElement.scrollWidth);
  check('도감: 휴대전화에서 옆으로 넘치지 않는다', wide <= 390, `${wide}px`);
  await shot('guide_phone');
  await page.setViewportSize({ width: 1280, height: 720 });
}

async function jobGuide() {
  const guide = (f, arg) => page.evaluate(f, arg);
  await page.goto(new URL('jobs.html', url).href);
  await page.waitForFunction('window.__guide', null, { timeout: 10000 });
  for (const job of ['basic', 'adele']) {
    await page.click(`#jobs [data-job="${job}"]`);
    await wait(400);
    const first = await guide(() => ({
      name: document.getElementById('job-name').textContent,
      traits: document.querySelectorAll('#traits > div').length,
      picture: document.getElementById('picture').naturalWidth,
      list: [...document.querySelectorAll('#list [data-hash]')].map((b) => b.dataset.hash),
      tiles: [...document.querySelectorAll('#skill-groups [data-hash]')].map((b) => b.dataset.hash),
    }));
    check(`직업 도감(${job}): 소개`, first.name && first.picture > 0 && first.traits >= 2 && first.tiles.join() === first.list.join(), `${first.list.length}개`);
    const bad = [];
    for (const hash of first.list) {
      await page.click(`#list [data-hash="${hash}"]`);
      await wait(30);
      const now = await guide(() => {
        __guide.seek(Math.floor(__guide.length() * 0.4));
        __guide.draw();
        const text = (id) => document.getElementById(id).textContent;
        return {
          hash: location.hash.slice(1), name: text('name'), line: text('summary'), more: text('detail'),
          how: document.querySelectorAll('#dodge li').length, facts: text('facts'), stages: document.querySelectorAll('#stages button').length,
        };
      });
      const complete = now.hash === hash && now.name && now.line && now.more && now.how && now.stages && !/NaN|undefined|null/.test(JSON.stringify(now));
      if (!complete) bad.push(now);
    }
    check(`직업 도감(${job}): 모든 항목에 장면과 글이 있다`, bad.length === 0, bad.length ? bad : '');
  }
  await page.goto(new URL('jobs.html#adele/erda_nova', url).href);
  await wait(100);
  check('직업 도감: 충전식 스킬은 충전 시간을 적는다', /충전/.test(await page.textContent('#facts')), await page.textContent('#facts'));
  await page.goto(new URL('jobs.html#adele/ruin', url).href);
  await wait(100);
  const ruin = await guide(() => document.getElementById('facts').textContent);
  check('직업 도감: 감소 전의 쿨타임을 적는다', /쿨타임60초/.test(ruin), ruin);
  await page.goto(new URL('jobs.html#adele/bloom', url).href);
  await wait(100);
  await page.click('#plays button:nth-child(2)');
  check('직업 도감: 비교 장면', await guide(() => __guide.state.play) === 'plain');
  await page.goto('about:blank');
  await page.goto(`${new URL('jobs.html', url).href}#adele/%E0`);
  await page.waitForFunction('window.__guide', null, { timeout: 10000 });
  check('직업 도감: 깨진 주소는 첫 화면을 연다', await page.isVisible('#overview') && !await page.textContent('#fatal'));
  await page.click('#jobs [data-job="adele"]');
  await page.setViewportSize({ width: 390, height: 844 });
  await wait(100);
  check('직업 도감: 휴대전화에서 옆으로 넘치지 않는다', await guide(() => document.documentElement.scrollWidth) <= 390);
  await page.click('#list [data-hash="adele/divide"]');
  await wait(100);
  check('직업 도감: 휴대전화에서 스킬을 고른다', await page.textContent('#name') === '디바이드 VI');
  // 맨 뒤의 스킬을 열어도 목록이 그 이름을 보여 준다
  const strip = async () => {
    await page.evaluate(() => { location.hash = [...document.querySelectorAll('#list [data-hash]')].at(-1).dataset.hash; });
    await wait(100);
    return guide(() => {
      const now = document.querySelector('nav [aria-current]').getBoundingClientRect();
      const box = document.querySelector('.strip').getBoundingClientRect();
      const head = document.querySelector('header').getBoundingClientRect();
      const covered = head.top < now.bottom && head.bottom > now.top && head.left < now.right;
      return now.left >= box.left && now.right <= box.right + 1 && !covered;
    });
  };
  check('직업 도감: 고른 스킬이 목록에서 보인다', await strip());
  // 주소창이 접히면 innerHeight만 늘고 clientHeight는 그대로다
  const ends = await guide(async () => {
    const root = document.scrollingElement;
    Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => innerHeight - 56 });
    const at = async (y) => { scrollTo(0, y); await new Promise((done) => { setTimeout(done, 60); }); return ['above', 'below'].map((k) => document.body.hasAttribute(`data-${k}`)); };
    const seen = [await at(0), await at(root.scrollHeight)];
    delete root.clientHeight;
    return seen;
  });
  check('도감: 주소창이 접혀도 끝까지 내리면 아래 표시가 없어진다', String(ends) === 'false,true,true,false', ends);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.click('#jobs [data-job="basic"]');
  await wait(100);
  check('직업 도감: 눕힌 화면에서도 직업과 스킬을 고른다', await page.textContent('#job-name') === '기본 캐릭터' && await strip());
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.click('.books a:not([aria-current])');
  await page.waitForFunction('window.__guide', null, { timeout: 10000 });
  check('도감 사이를 오간다', page.url().includes('patterns.html') && await page.isVisible('#overview'), page.url());
}

/** AI 소개: 세 언어와 화면 크기마다 넘치지 않고, 다른 도감과 GitHub로 이어진다. */
async function aiPage() {
  await page.goto(new URL('jobs.html', url).href);
  await page.click('.books a[href="ai.html"]');
  await page.waitForSelector('.langs button');
  check('AI 소개: 도감에서 연다', page.url().includes('ai.html') && await page.evaluate(() => document.getElementById('picture').decode().then(() => true)));
  for (const [lang, readme] of [['ko', 'README.md'], ['en', 'README.en.md'], ['ja', 'README.ja.md']]) {
    await page.goto(new URL(`ai.html?lang=${lang}`, url).href);
    await page.waitForSelector('.langs button');
    check(`AI 소개(${lang}): GitHub 주소`, (await page.getAttribute('.go a', 'href')).endsWith(`/maple-rl/blob/main/${readme}`));
    for (const file of ['ai.html', 'patterns.html', 'jobs.html']) {
      await page.goto(new URL(file, url).href);
      await page.waitForSelector('.langs button');
      for (const [width, height] of [[320, 568], [360, 740], [390, 844], [740, 360], [844, 390], [1280, 720], [2560, 1440]]) {
        await page.setViewportSize({ width, height });
        await wait(40);
        const seen = await page.evaluate(() => {
          const rect = (el) => el.getBoundingClientRect();
          const parts = [...document.querySelectorAll('.books a, header > .button')].map(rect);
          const strip = document.querySelector('.page > nav');
          const head = rect(document.querySelector('header'));
          return {
            wide: document.documentElement.scrollWidth - innerWidth,
            apart: parts.every((a, i) => a.left >= 0 && a.right <= innerWidth && parts.slice(i + 1).every((b) => a.right <= b.left + 1 || a.bottom <= b.top + 1)),
            clear: !strip || getComputedStyle(document.querySelector('header')).position !== 'fixed' || (parts.every((a) => a.left >= head.left) && rect(strip).right <= head.left + 17),
          };
        });
        const good = seen.wide <= 0 && seen.apart && seen.clear;
        if (!good || height === 720) check(`도감(${lang}) ${file}: 머리글과 글이 넘치지 않는다 ${width}x${height}`, good, seen);
        if (file === 'ai.html') await shot(`ai_${lang}_${width}`);
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(new URL('ai.html?lang=ko', url).href);
}

/** 처음에는 브라우저의 언어로 열리고, 고른 언어는 다른 페이지에서도 이어진다. */
async function languages() {
  const context = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 720 } });
  const other = await context.newPage();
  other.on('pageerror', (e) => errors.push(e.message));
  const lang = () => other.evaluate(() => document.documentElement.lang);
  const korean = () => other.evaluate(() => {
    const copy = document.body.cloneNode(true);
    copy.querySelectorAll('.langs, script').forEach((el) => el.remove());
    const words = [copy.textContent, document.title, ...[...copy.querySelectorAll('*')].flatMap((el) => ['title', 'aria-label', 'alt'].map((a) => el.getAttribute(a) ?? ''))];
    return words.join('\n').match(/.*[가-힣].*/g) ?? [];
  });
  const opened = (name) => other.waitForFunction(`window.${name}`, null, { timeout: 10000 });
  await other.goto(url);
  await opened('__viewer');
  check('언어: 한국어도 일본어도 아니면 영어로 연다', await lang() === 'en' && await other.isVisible('#start'));
  check('언어: 영어 화면에 한국어가 없다', (await korean()).length === 0, await korean());
  await other.click('#start');
  await other.waitForTimeout(300);
  await other.click('#open-settings');
  check('언어: 싸우는 중이면 전투가 끝난다고 알린다', await other.isVisible('#lang-help'));
  await other.click('.langs [lang="ja"]');
  await other.waitForFunction(() => document.documentElement.lang === 'ja' && window.__viewer);
  check('언어: 바꾸면 일본어로 열린다', (await korean()).length === 0 && !await other.isVisible('#lang-help'), await korean());
  for (const [file, hash] of [['patterns.html', 'altar'], ['jobs.html', 'adele/bloom']]) {
    await other.goto(new URL(`${file}#${hash}`, url).href);
    await opened('__guide');
    check(`언어: ${file}에서도 이어진다`, await lang() === 'ja' && (await korean()).length === 0, await korean());
    await other.click('.langs [lang="en"]');
    await other.waitForFunction(() => document.documentElement.lang === 'en' && window.__guide);
    check(`언어: ${file}에서 바꿔도 보던 항목이 남는다`, other.url().endsWith(`#${hash}`) && (await korean()).length === 0, other.url());
    await other.click('.langs [lang="ja"]');
    await other.waitForFunction(() => document.documentElement.lang === 'ja' && window.__guide);
  }
  await other.goto(`${url}?lang=ko`);
  await opened('__viewer');
  check('언어: 주소의 lang이 먼저다', await lang() === 'ko' && await other.textContent('#start') === '시작');
  await context.close();
}

/** 처음 온 사람의 첫 화면과 튜토리얼. 단계를 넘기는 조건은 tests/tutorial.mjs가 본다. */
async function tutorial() {
  for (const [name, options] of [
    ['PC', { viewport: { width: 1280, height: 720 } }],
    ['큰 화면', { viewport: { width: 2560, height: 1440 } }],
    ['작은 창', { viewport: { width: 800, height: 600 } }],
    ['눕힘', { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true }],
    ['좁게 눕힘', { viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true }],
    ['돌림', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
    ['세움', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, facing: 'portrait' }],
    ['영어 눕힘', { viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true, locale: 'en-US' }],
    ['일본어 세움', { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, facing: 'portrait', locale: 'ja-JP' }],
  ]) {
    const { facing, ...rest } = options;
    const context = await plainContext({ locale: 'ko-KR', ...rest });
    if (facing) await context.addInitScript((way) => localStorage.setItem('facing', way), facing);
    const p = await context.newPage();
    p.on('pageerror', (e) => errors.push(`튜토리얼 ${name}: ${e.message}`));
    await p.goto(`${url}${url.includes('?') ? '&' : '?'}seed=7`);
    await p.waitForFunction('window.__viewer');
    const info = () => p.evaluate(() => {
      const { sim, state } = __viewer;
      const boss = JSON.parse(sim.boss_json());
      return { mist: boss.mist, guard: sim.full_cooldowns()[2], x: boss.spawn_x, level: document.querySelector('#levels [aria-pressed="true"]').value, seed: state.seed, lesson: document.body.dataset.lesson };
    });
    const before = await info();
    if (name === 'PC') {
      check('처음 오면 이지다', before.level === 'easy' && before.mist === null && before.guard === 600, before);
      check('처음 오면 튜토리얼을 눈에 띄게 한다', await p.evaluate(() => document.getElementById('tutorial').classList.contains('primary')));
    }
    await p.evaluate(() => document.getElementById('tutorial').click());
    const bad = [];
    for (const step of ['attack', 'jump', 'up_jump', 'behind', 'guard', 'threads', 'altar', 'end']) {
      await wait(150);
      if (step === 'altar') {
        // 제단이 나와 글과 버튼이 가장 많을 때
        await p.evaluate(() => { for (let i = 0; i < 1500 && !__viewer.state.snap.gimmick.altar; i++) __viewer.step(1); __viewer.step(1); });
      }
      const seen = await p.evaluate(() => {
        const box = document.getElementById('lesson').getBoundingClientRect();
        const shown = [...document.querySelectorAll('.boss-hud .boss-bar, .skulls, .scythe, .altar, .vitals, .slot, .pad, .commands button, #modes')]
          .filter((el) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length);
        const over = shown.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width && r.left < box.right - 1 && r.right > box.left + 1 && r.top < box.bottom - 1 && r.bottom > box.top + 1;
        });
        return {
          lesson: document.body.dataset.lesson,
          over: over.map((el) => el.id || el.className),
          inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          hint: document.querySelectorAll('[data-hint]').length,
        };
      });
      const wanted = step === 'end' ? seen.hint === 0 : seen.hint > 0;
      if (seen.lesson !== step || seen.over.length || !seen.inside || !wanted) bad.push([step, seen]);
      if (shots) await p.screenshot({ path: join(shots, `tutorial_${name}_${step}.png`) });
      if (step !== 'end') await p.evaluate(() => document.getElementById('lesson-next').click());
    }
    check(`튜토리얼(${name}): 단계마다 글이 다른 표시를 가리지 않는다`, bad.length === 0, bad);
    await p.evaluate(() => document.getElementById('lesson-quit').click());
    const after = await info();
    check(`튜토리얼(${name}): 끝내면 원래 설정과 보스로 돌아온다`, JSON.stringify(after) === JSON.stringify(before) && await p.isVisible('#settings'), after);
    if (name === 'PC') {
      check('튜토리얼을 한 번 열면 시작 버튼이 눈에 띈다', await p.evaluate(() => document.getElementById('start').classList.contains('primary') && !document.getElementById('tutorial').classList.contains('primary')));
      // 키를 바꾸면 안내도 바뀌고, 익스트림을 골랐어도 이지의 보스로 연습한다
      await p.click('#levels button[value="extreme"]');
      await p.click('#tutorial');
      await p.evaluate(() => __viewer.input.bind('attack', 'KeyG'));
      await p.keyboard.down('ArrowRight');
      await wait(400);
      await p.keyboard.up('ArrowRight');
      const [keys, moved, damage] = await p.evaluate(() => [document.querySelector('#lesson .help').textContent, __viewer.state.snap.player.x, JSON.parse(__viewer.sim.boss_json()).patterns[0].damage]);
      check('튜토리얼: 바꾼 키를 알려 주고 직접 움직인다', keys.includes('G') && moved > 710 && Math.abs(damage - 0.1) < 1e-6, { keys, moved, damage });
      await p.keyboard.press('Enter');
      await wait(60);
      check('튜토리얼: 다시 시작은 그 단계만 다시 한다', await p.evaluate(() => document.body.dataset.lesson === 'attack' && __viewer.state.snap.frame < 20));
      // 버튼으로 넘기지 않고 직접 해서 끝까지 간다
      const played = await p.evaluate(() => {
        const { input, state, step } = __viewer;
        const now = () => document.body.dataset.lesson;
        const until = (done, each = () => {}) => { for (let i = 0; i < 2400 && !done(); i++) { each(i); step(1); } };
        const path = [now()];
        const leave = (each) => { const from = now(); until(() => now() !== from, each); input.clear(); path.push(now()); };
        const telegraph = (left) => { const { actor } = state.snap.boss; return actor.phase === 'telegraph' && actor.left <= left; };
        input.press('right');
        until(() => state.snap.player.x > 880);
        input.clear();
        input.press('attack');
        leave();
        leave((i) => { if (i % 12 === 0) input.press('jump'); if (i % 12 === 6) input.release('jump'); });
        input.press('up');
        leave((i) => { if (i % 12 === 0) input.press('jump'); if (i % 12 === 6) input.release('jump'); });
        until(() => state.snap.player.hp < 1);
        until(() => state.snap.player.hp === 1); // 맞으면 처음부터 다시
        const retried = document.querySelector('.lesson-head b').textContent;
        leave(() => { if (telegraph(40)) input.press('dash'); });
        leave(() => { if (telegraph(20)) input.press('guard'); });
        document.getElementById('lesson-next').click();
        path.push(now());
        leave(() => {
          const { player, gimmick: { altar } } = state.snap;
          if (!altar) return;
          input.clear();
          if (Math.abs(altar.x - player.x) > 40) input.press(altar.x > player.x ? 'right' : 'left');
          else input.press('interact');
        });
        return { path, retried };
      });
      check('튜토리얼: 시킨 대로 하면 저절로 끝까지 넘어간다', played.path.join() === 'attack,jump,up_jump,behind,guard,threads,altar,end' && played.retried.includes('앞에 있으면'), played);
      await p.keyboard.press('Escape');
      check('튜토리얼: Esc로 그만두면 고른 난이도가 남는다', (await info()).level === 'extreme' && await p.evaluate(() => JSON.parse(__viewer.sim.boss_json()).mist.damage_per_second > 0.29));
      await p.click('#tutorial');
      for (let i = 0; i < 7; i++) await p.click('#lesson-next');
      await wait(50);
      await p.click('#lesson-next');
      await wait(200);
      check('튜토리얼: 끝나고 시작을 누르면 고른 난이도로 싸운다', await p.evaluate(() => document.getElementById('level').textContent === '익스트림' && __viewer.state.started && __viewer.state.snap.frame > 0 && !document.body.classList.contains('lesson') && document.getElementById('lesson').hidden));
    }
    await context.close();
  }
}

try {
  const parts = [readyKeys, realTime, movementKeys, skillKeys, skillTips, attackHeld, hudStates, bigScreen, settings, altarKey, modesAndButtons, situations, drawTime, extremeMode, damageMult, result, winChance, closedJob, basicClass, handover, mobile, firstLook, placing, watchAi, patternGuide, jobGuide, aiPage, languages, tutorial];
  await loading();
  if (only && !only.includes('realTime')) {
    // 뒤쪽 점검은 전투가 시작되어 멈춰 있는 상태를 전제로 한다
    await key.press('Enter');
    await key.press('p');
  }
  for (const part of parts) {
    if (!only || only.split(',').includes(part.name)) await part();
  }
  check('콘솔 오류 없음', errors.length === 0, errors.join(' | '));
} catch (e) {
  failed++;
  console.error(e, errors);
} finally {
  await browser.close();
}
console.log(failed ? `실패 ${failed}개` : '모두 통과');
process.exit(failed ? 1 : 0);
