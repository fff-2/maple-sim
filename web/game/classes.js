// 직업별 화면 구성: 기본 키, 화면에 놓을 스킬 칸, 시작 화면의 조작 안내.
// 여기에 없는 직업은 스킬 순서대로 자동으로 만든다. 규칙과 수치는 여기 두지 않는다.

import { t, tn } from '../i18n/lang.js';

/** 점프, 이동, 제단은 모든 직업에 있다. 기본 키를 달리하려면 직업의 `moves`에 적는다. */
const MOVES = [
  { id: 'left', label: t('왼쪽 이동'), code: 'ArrowLeft', type: 'hold' },
  { id: 'right', label: t('오른쪽 이동'), code: 'ArrowRight', type: 'hold' },
  { id: 'up', label: t('위 (점프와 함께: 윗점프)'), code: 'ArrowUp', type: 'hold' },
  { id: 'down', label: t('엎드리기'), code: 'ArrowDown', type: 'hold' },
  { id: 'jump', label: t('점프'), code: 'Space', type: 'hold' },
  { id: 'interact', label: t('제단 해제'), code: 'KeyN', type: 'hold' },
];
const COMMANDS = [
  { id: 'handover', label: t('AI와 교대'), code: 'Digit0', type: 'command' },
  { id: 'pause', label: t('일시정지'), code: 'KeyP', type: 'command' },
  { id: 'restart', label: t('시작 / 다시 시작'), code: 'Enter', type: 'command' },
  { id: 'debug', label: t('개발자 정보'), code: 'Backquote', type: 'command' },
  { id: 'step', label: t('한 프레임 진행 (정지 중)'), code: 'Period', type: 'command' },
];

/** 새 동작의 기본 키가 막혔거나 정해지지 않았을 때 차례로 쓸 키 */
export const SPARE_KEYS = [
  ...'RQWEASDFZXCVBMTGYUIOHJKL'.split('').map((c) => `Key${c}`),
  ...Array.from({ length: 10 }, (_, i) => `Digit${(i + 1) % 10}`),
  'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Semicolon', 'Quote', 'Comma', 'Slash', 'Backslash', 'ShiftLeft',
  ...Array.from({ length: 10 }, (_, i) => `Numpad${i}`),
];

/** 공개한 웹에서 아직 고를 수 없는 직업. 준비가 끝나면 지운다. */
const CLOSED = ['adele'];
/** 만드는 컴퓨터에서는 열려 있다. 주소에 ?closed를 붙이면 공개한 웹처럼 막힌다. */
export const isClosed = (id) => CLOSED.includes(id)
  && (!['127.0.0.1', 'localhost'].includes(location.hostname) || new URLSearchParams(location.search).has('closed'));

/** 직업을 고르는 단추의 그림. 없으면 이름과 설명만 나온다. */
export const PORTRAITS = { basic: './art/basic-small.webp', adele: './art/adele-small.webp' };

const LAYOUTS = {
  basic: {
    storage: 'boss-sim.keys.basic',
    keys: { attack: 'KeyA', dash: 'ShiftLeft', guard: 'KeyD' }, // 공격과 막는 키는 대전과 같다
    moves: { interact: 'KeyS' },
    slots: [['attack', 'jump', 'dash', 'guard']],
    touch: ['attack', 'dash', 'guard'],
    help: [[['up', 'jump'], t('윗점프')], [['dash'], t('대시')], [['guard'], t('무적')]],
  },
  adele: {
    storage: 'boss-sim.keys.2',
    // 공격 스킬은 왼쪽 글자 키, 버프와 공용 스킬은 숫자 줄과 오른쪽 글자 키에 둔다.
    keys: {
      glint: 'ShiftLeft', maestro: 'KeyQ', einheit: 'KeyW', ruefe: 'KeyE', divide: 'KeyR',
      marker: 'KeyA', infinite: 'KeyS', bloom: 'KeyD', storm: 'KeyF',
      gathering: 'KeyZ', ruin: 'KeyX', restore: 'KeyC', burst: 'KeyV', squall: 'KeyB',
      dike: 'Digit3', grave: 'Digit4', tread: 'Digit5', order: 'KeyT', territory: 'KeyG', feather: 'KeyY', blink: 'Minus',
      styx: 'Digit1', erda_nova: 'Digit2',
      aura_weapon: 'KeyU', overdrive: 'KeyI', blessing: 'KeyO', race_of_god: 'KeyH', nobility: 'KeyJ', body_of_steel: 'KeyK',
      will_of_erda: 'KeyL', lef_will: 'Semicolon',
    },
    touch: ['divide', 'glint', 'dike'],
    // 휴대전화에서 작은 칸을 놓는 순서. 한 쪽에 눕히면 7개, 세우면 11개가 보인다. 눕혔을 때 둘째 쪽은 극딜 버프부터 마커까지 차례로 누르는 스킬이고, 그다음은 첫 쪽에서 이어 누른다.
    touchSlots: [
      'order', 'gathering', 'bloom', 'territory', 'ruefe', 'einheit', 'will_of_erda',
      'burst', 'styx', 'infinite', 'storm', 'squall', 'ruin', 'marker',
      'maestro', 'grave', 'erda_nova', 'feather', 'blink', 'tread', 'lef_will',
    ],
    // 극딜 시퀀스가 켜 주는 버프는 칸을 두지 않는다. 키로는 따로 쓸 수 있다.
    // 첫 묶음은 늘 보는 스킬이라 크게, 둘째 묶음은 그림과 키만 두 줄로 작게, 극딜에서 누르는 차례대로 놓는다.
    slots: [
      ['divide', 'burst', 'order', 'territory', 'gathering', 'bloom', 'jump', 'glint', 'dike'],
      ['styx', 'infinite', 'storm', 'squall', 'ruin', 'marker', 'einheit', 'maestro', 'ruefe', 'grave', 'erda_nova', 'tread', 'feather', 'blink', 'will_of_erda', 'lef_will'],
    ],
    // 휴대전화의 칸에 들어가는 이름
    short: {
      infinite: t('인피니트'), einheit: t('아인'), grave: t('그레이브'), will_of_erda: t('에르다'), styx: t('스틱스'),
    },
    names: {
      up_jump: t('윗볼트'), order: t('오더'), territory: t('테리토리'), gathering: t('게더링'), bloom: t('블로섬'), dike: t('다이크'),
      einheit: t('아인하이트'), ruefe: t('뤼페'), burst: t('극딜'), maestro: t('마에스트로'),
      erda_nova: t('노바'), will_of_erda: t('에르다 의지'), lef_will: t('레프 의지'),
      aura_weapon: t('오라웨폰'), overdrive: t('풀드라이브'), blessing: t('여신 축복'), race_of_god: t('레이스 오브갓'), body_of_steel: t('바오스'),
    },
    help: [[['up', 'jump'], t('윗볼트')], [['burst'], t('극딜 버프')], [['order'], t('오더')]],
  },
};

/** 칸에 그리는 선 그림 (24x24). 여기에 없는 스킬은 마름모로 그린다. */
const SWORD = '<path d="M20 4l-1.2 5.2-8.6 8.6-4-4 8.6-8.6zM5 13l6 6M7.6 16.4L4 20"/>';
const CHEVRONS = '<path d="M5 6l6 6-6 6M12.5 6l6 6-6 6"/>';
const SHIELD = '<path d="M12 3l7 2.6v5.8c0 4.4-2.9 7.4-7 9.6-4.1-2.2-7-5.2-7-9.6V5.6z"/>';
const PETAL = 'M12 11C9.6 8.2 9.6 5.6 12 2.8c2.4 2.8 2.4 5.4 0 8.2z';
const WAVE = 'c3-2.6 6 2.6 9 0s6 2.6 9 0';
const ICONS = {
  jump: '<path d="M12 19V6M6 12l6-6 6 6"/>',
  walk: '<path d="M4 12h15M13 6l6 6-6 6"/>',
  air_jump: '<path d="M4 18C6 11 11 8 19 8M14 3.5L19.5 8 14 12.5M4 21h4"/>',
  up_jump: '<path d="M12 20V9M7 13.5L12 8.5l5 5M7 8l5-5 5 5"/>',
  crouch: '<path d="M12 4v10M7 9.5l5 5 5-5M4 19.5h16"/>',
  interact: '<path d="M12 3c2.2 2.4 3 3.9 3 5.4a3 3 0 0 1-6 0C9 6.9 9.8 5.4 12 3zM5 15.5h14M8 15.5V20M16 15.5V20M4.5 20.5h15"/>',
  attack: SWORD,
  heavy: '<path d="M12 2.5l2.6 4v8.5H9.400V6.5zM7 15h10M12 15v6"/><path d="M3.5 7l2 3M20.500 7l-2 3M3 13h2.500M18.500 13H21"/>',
  dash: CHEVRONS,
  guard: SHIELD,
  divide: '<path d="M4 19.5C12 18 18 12.5 20 3.5c1 10.5-6 16.5-16 16z" fill="currentColor"/><path d="M4 12.5c4-1 7.5-4 9-8.5"/>',
  burst: '<path d="M12 2.5l2 5.8 5-3.3-2.8 5.2 5.3 1.8-5.3 1.8 2.8 5.2-5-3.3-2 5.8-2-5.8-5 3.3 2.8-5.2L2.5 12l5.3-1.8L5 5l5 3.3z"/>',
  order: '<path d="M12 3l1.8 3.5V16h-3.6V6.5zM12 16v4.5M5 7.5l1.4 2.7V16H3.6v-5.8zM5 16v3M19 7.5l1.4 2.7V16h-2.8v-5.8zM19 16v3"/>',
  gathering: '<path d="M4 4l5.5 5.5M20 4l-5.5 5.5M4 20l5.5-5.5M20 20l-5.5-5.5M9.5 5.5v4h-4M14.5 5.5v4h4M9.5 18.5v-4h-4M14.5 18.5v-4h4"/>',
  bloom: `<path d="${PETAL}"/><path d="${PETAL}" transform="rotate(72 12 12)"/><path d="${PETAL}" transform="rotate(144 12 12)"/><path d="${PETAL}" transform="rotate(216 12 12)"/><path d="${PETAL}" transform="rotate(288 12 12)"/>`,
  territory: '<path d="M12 3v10.5M9 10.5l3 3 3-3"/><ellipse cx="12" cy="17" rx="9" ry="3.6"/>',
  marker: '<path d="M12 3l3.3 5.5L12 14 8.7 8.5zM5.5 11.5l2.3 4-2.3 4-2.3-4zM18.5 11.5l2.3 4-2.3 4-2.3-4z"/>',
  storm: '<path d="M12 12a2 2 0 1 1 2 2c-3.5 0-6-1.5-6-4.5S11 4 14.5 4 20 7 20 11c0 5-4 9-9 9-3.5 0-6-1.5-7-3.5"/>',
  infinite: '<path d="M12 12c-2-3-3.7-4.5-5.7-4.5a4.5 4.5 0 0 0 0 9c2 0 3.7-1.5 5.7-4.5zm0 0c2-3 3.7-4.5 5.7-4.5a4.5 4.5 0 0 1 0 9c-2 0-3.7-1.5-5.7-4.5z"/>',
  ruin: '<path d="M9.5 2.5h5V12L12 16l-2.5-4zM3.5 20.5l3.5-3 2.5 3 3-2.5 3 2.5 2-2.5 3 2.5"/>',
  restore: '<path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4M19.5 3v4h-4M12 9v6M9 12h6"/>',
  glint: CHEVRONS,
  dike: `${SHIELD}<path d="M12 7.5v8M9.3 10h5.4"/>`,
  feather: '<path d="M20 4C11.5 4 6.5 8.5 6.5 15c7.5 1 12.5-3 13.5-11zM14 9.5L4.5 20"/>',
  blink: '<circle cx="12" cy="12" r="8.5" stroke-dasharray="3 3.7"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
  tread: '<path d="M12 3v10M7.5 8.5L12 13l4.5-4.5M4 17h16M7.5 20.5h9"/>',
  grave: '<path d="M12 3v13M8 7h8M4.5 20.5h15M8 20.5c0-2.6 1.6-4.5 4-4.5s4 1.9 4 4.5"/>',
  maestro: '<path d="M4 17C4 9.5 9.5 4 18 3.5 12.5 6 9 9.5 8 15zM10 20.5c1.5-6 5-9.5 11-10.5-4 2.5-6 5.5-6.5 10.5z"/>',
  styx: `<path d="M3 7.5${WAVE}M3 12.5${WAVE}M3 17.5${WAVE}"/>`,
  squall: '<path d="M10.3 13.7a4 4 0 0 1 0-5.7l2-2A4 4 0 0 1 18 11.7l-1.3 1.3M13.7 10.3a4 4 0 0 1 0 5.7l-2 2A4 4 0 0 1 6 12.3L7.3 11"/>',
  erda_nova: '<circle cx="12" cy="12" r="2.6" fill="currentColor"/><circle cx="12" cy="12" r="6"/><path d="M12 1.5V4M12 20v2.5M1.5 12H4M20 12h2.5M4.6 4.6l1.7 1.7M17.7 17.7l1.7 1.7M4.6 19.4l1.7-1.7M17.7 6.3l1.7-1.7"/>',
  will_of_erda: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><circle cx="12" cy="12" r="3"/>',
  lef_will: '<path d="M12 21v-9M12 13C12 8.5 9 6 3.5 6 3.5 10.5 6.5 13 12 13zM12 10.5C12 6 15 3.5 20.5 3.5c0 4.5-3 7-8.5 7zM8 21h8"/>',
  einheit: '<path d="M12 2.5l2 4V15h-4V6.5zM8.5 15h7M12 15v5"/><path d="M5 5l1.3 2.5V13M19 5l-1.3 2.5V13M3 21c5-2 13-2 18 0"/>',
  ruefe: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3a9 9 0 0 1 9 9M12 21a9 9 0 0 1-9-9M12 3l3-1.5M12 3l2 3M12 21l-3 1.5M12 21l-2-3"/>',
  nobility: '<path d="M4 18.5h16M5 15.5L3.5 7l5 3.5L12 4.5l3.5 6 5-3.5L19 15.5z"/>',
  body_of_steel: '<path d="M12 3L4.5 6v5c0 5 3 8 7.5 10 4.5-2 7.5-5 7.5-10V6z"/><path d="M12 7v10M8 11h8"/><path d="M8 14.5h8"/>',
  aura_weapon: '<path d="M13.5 2.5l1.5 3V15h-3V5.5zM10.5 15h6M13.5 15v5"/><path d="M8 5C4.5 8.5 4.5 14 8 18M5 8.5c-1.5 2.5-1.5 4.5 0 7M19 6c2 3.5 2 7 0 10"/>',
  overdrive: '<circle cx="12" cy="12" r="9"/><path d="M13.5 5L8 13h4l-1.5 6L16 11h-4z"/>',
  blessing: '<path d="M12 21V9M12 9c0-3-1.5-5-4-6 0 3 1 5 4 6zM12 9c0-3 1.5-5 4-6 0 3-1 5-4 6zM12 14c-3 0-5.5-1-7-4 3.5-.5 6 1 7 4zM12 14c3 0 5.5-1 7-4-3.5-.5-6 1-7 4zM8 21h8"/>',
  race_of_god: '<circle cx="12" cy="8" r="4"/><path d="M12 1.5V2.5M5 8H4M20 8h-1M7 3l.7.7M17 3l-.7.7M6 21c0-4 2.5-6.5 6-6.5s6 2.5 6 6.5"/>',
  creation: '<path d="M4 20L15.5 8.5l1-4.5 4.5-1-1 4.5L8.5 19M4 14.5L12 6.5M9.5 20l8-8"/>',
  shard: '<path d="M7 3l2.5 5L7 13 4.5 8zM16.5 4l2.5 4.5-2.5 4.5L14 8.5zM12 11.5l2.5 4.700L12 21l-2.5-4.800z"/>',
  hecate: '<path d="M15 3.5a9 9 0 1 0 5.5 12A7.5 7.5 0 0 1 15 3.5z"/><path d="M18 4v4M16 6h4"/>',
  aura_wave: '<path d="M4 4c8 1 11 4.5 11 8s-3 7-11 8c4-2.5 6-5 6-8S8 6.5 4 4zM18 7c1.5 3 1.5 7 0 10M21 9c.8 2 .8 4 0 6"/>',
  spell_storm: '<path d="M12 2.5l-2 4.5h4l-3 5M5.5 9l-1.5 4h3l-2 4.5M18.5 9L17 13h3l-2 4.5"/><path d="M6 21h12"/>',
};
const DIAMOND = '<path d="M12 4l6 8-6 8-6-8z"/>';
export const iconOf = (id) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[id] ?? DIAMOND}</svg>`;

/** 따로 정하지 않은 직업: 직접 쓰는 스킬에 차례대로 키를 준다. */
function plainLayout({ id, skills, auto_rules: rules }) {
  const own = skills.map((s) => s.id).filter((s) => !rules.some((r) => r.skill === s));
  return {
    storage: `boss-sim.keys.${id}`,
    keys: Object.fromEntries(own.map((s, i) => [s, SPARE_KEYS[i]])),
    slots: [[...own.slice(0, 1), 'jump', ...own.slice(1, 12)]],
    touch: own.slice(0, 3),
  };
}

/** 직업 JSON으로 화면 구성을 만든다. */
export function layoutFor(classDef) {
  const attack = classDef.action_slots.main_attack;
  const upJump = classDef.physics.up_jump_velocity > 0;
  const own = LAYOUTS[classDef.id] ?? plainLayout(classDef);
  const skills = Object.entries(own.keys).map(([id, code]) => ({
    id, code, type: 'skill', label: tn(classDef.skills.find((s) => s.id === id).name),
  }));
  return {
    upJump,
    storage: own.storage,
    slots: own.slots,
    /** 손가락 조작에서 오른쪽에 크게 놓을 스킬. 첫 번째가 가장 크다. 나머지는 화면 아래의 칸에 남는다. */
    touch: own.touch,
    touchSlots: own.touchSlots ?? own.slots.flat().filter((id) => id !== 'jump' && !own.touch.includes(id)),
    names: own.names ?? {},
    short: own.short ?? {},
    bindings: [...MOVES.filter((b) => b.id !== 'up' || upJump).map((b) => ({ ...b, code: own.moves?.[b.id] ?? b.code })), ...skills, ...COMMANDS],
    /** 시작 화면의 조작 안내: [함께 누를 키들, 설명] */
    help: [
      [['left', 'right'], t('이동')], [['jump'], t('점프 (공중에서 한 번 더)')], [['down'], t('엎드리기')],
      [[attack], t('공격')], ...(own.help ?? []), [['interact'], t('제단')],
    ],
  };
}
