// 직업별 화면 구성: 기본 키, 화면에 놓을 스킬 칸, 시작 화면의 조작 안내.
// 여기에 없는 직업은 스킬 순서대로 자동으로 만든다. 규칙과 수치는 여기 두지 않는다.

/** 점프, 이동, 제단은 모든 직업이 같다. */
const MOVES = [
  { id: 'left', label: '왼쪽 이동', code: 'ArrowLeft', type: 'hold' },
  { id: 'right', label: '오른쪽 이동', code: 'ArrowRight', type: 'hold' },
  { id: 'up', label: '위 (점프와 함께: 윗점프)', code: 'ArrowUp', type: 'hold' },
  { id: 'down', label: '엎드리기', code: 'ArrowDown', type: 'hold' },
  { id: 'jump', label: '점프', code: 'Space', type: 'hold' },
  { id: 'interact', label: '제단 해제', code: 'KeyN', type: 'hold' },
];
const COMMANDS = [
  { id: 'handover', label: 'AI와 교대', code: 'Digit0', type: 'command' },
  { id: 'pause', label: '일시정지', code: 'KeyP', type: 'command' },
  { id: 'restart', label: '시작 / 다시 시작', code: 'Enter', type: 'command' },
  { id: 'debug', label: '개발자 정보', code: 'Backquote', type: 'command' },
  { id: 'step', label: '한 프레임 진행 (정지 중)', code: 'Period', type: 'command' },
];

/** 새 동작의 기본 키가 막혔거나 정해지지 않았을 때 차례로 쓸 키 */
export const SPARE_KEYS = [
  ...'RQWEASDFZXCVBMTGYUIOHJKL'.split('').map((c) => `Key${c}`),
  ...Array.from({ length: 10 }, (_, i) => `Digit${(i + 1) % 10}`),
  'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Semicolon', 'Quote', 'Comma', 'Slash', 'Backslash', 'ShiftLeft',
  ...Array.from({ length: 10 }, (_, i) => `Numpad${i}`),
];

const LAYOUTS = {
  basic: {
    storage: 'boss-sim.keys.basic',
    keys: { attack: 'KeyR', dash: 'ShiftLeft', guard: 'KeyE' },
    slots: [['attack', 'dash', 'guard']],
    touch: ['attack', 'dash', 'guard'],
    help: [[['up', 'jump'], '윗점프'], [['dash'], '대시'], [['guard'], '무적']],
  },
  adele: {
    storage: 'boss-sim.keys.2',
    // 공격 스킬은 왼쪽 글자 키, 버프와 공용 스킬은 숫자 줄과 오른쪽 글자 키에 둔다.
    keys: {
      glint: 'ShiftLeft', maestro: 'KeyQ', einheit: 'KeyW', ruefe: 'KeyE', divide: 'KeyR',
      marker: 'KeyA', infinite: 'KeyS', bloom: 'KeyD', storm: 'KeyF',
      gathering: 'KeyZ', ruin: 'KeyX', restore: 'KeyC', burst: 'KeyV', semi_burst: 'KeyB', squall: 'KeyM',
      dike: 'Digit3', grave: 'Digit4', tread: 'Digit5', order: 'KeyT', territory: 'KeyG', feather: 'KeyY', blink: 'Minus',
      styx: 'Digit1', erda_nova: 'Digit2',
      aura_weapon: 'KeyU', overdrive: 'KeyI', blessing: 'KeyO', race_of_god: 'KeyH', nobility: 'KeyJ', body_of_steel: 'KeyK',
      will_of_erda: 'KeyL', lef_will: 'Semicolon',
    },
    touch: ['divide', 'glint', 'dike'],
    // 극딜 시퀀스가 켜 주는 버프는 칸을 두지 않는다. 키로는 따로 쓸 수 있다.
    slots: [
      ['divide', 'burst', 'semi_burst', 'order', 'gathering', 'bloom', 'territory', 'marker', 'storm', 'infinite', 'ruin', 'restore'],
      ['glint', 'dike', 'feather', 'blink', 'tread', 'grave', 'maestro', 'styx', 'squall', 'erda_nova', 'will_of_erda', 'lef_will'],
    ],
    names: {
      einheit: '아인하이트', ruefe: '뤼페', burst: '극딜', semi_burst: '준극딜', maestro: '마에 스트로',
      erda_nova: '노바', will_of_erda: '에르다 의지', lef_will: '레프 의지',
      aura_weapon: '오라웨폰', overdrive: '풀드라이브', blessing: '여신 축복', race_of_god: '레이스 오브갓', body_of_steel: '바오스',
    },
    help: [[['up', 'jump'], '윗볼트'], [['burst'], '극딜'], [['semi_burst'], '준극딜']],
  },
};

/** 따로 정하지 않은 직업: 직접 쓰는 스킬에 차례대로 키를 준다. */
function plainLayout({ id, skills, auto_rules: rules }) {
  const own = skills.map((s) => s.id).filter((s) => !rules.some((r) => r.skill === s));
  return {
    storage: `boss-sim.keys.${id}`,
    keys: Object.fromEntries(own.map((s, i) => [s, SPARE_KEYS[i]])),
    slots: [own.slice(0, 12)],
    touch: own.slice(0, 3),
  };
}

/** 직업 JSON으로 화면 구성을 만든다. */
export function layoutFor(classDef) {
  const attack = classDef.action_slots.main_attack;
  const upJump = classDef.physics.up_jump_velocity > 0;
  const own = LAYOUTS[classDef.id] ?? plainLayout(classDef);
  const skills = Object.entries(own.keys).map(([id, code]) => ({
    id, code, type: 'skill', label: classDef.skills.find((s) => s.id === id).name,
  }));
  return {
    upJump,
    storage: own.storage,
    slots: own.slots,
    /** 손가락 조작에서 오른쪽에 크게 놓을 스킬. 첫 번째가 가장 크다. 나머지는 화면 아래의 칸에 남는다. */
    touch: own.touch,
    names: own.names ?? {},
    bindings: [...MOVES.filter((b) => b.id !== 'up' || upJump), ...skills, ...COMMANDS],
    /** 시작 화면의 조작 안내: [함께 누를 키들, 설명] */
    help: [
      [['left', 'right'], '이동'], [['jump'], '점프 (공중에서 한 번 더)'], [['down'], '엎드리기'],
      [[attack], '공격'], ...(own.help ?? []), [['interact'], '제단'],
    ],
  };
}
