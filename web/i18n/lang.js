// 화면의 글을 고른 언어로 바꾼다. 코드와 HTML에는 한국어를 적고, 그 글을 그대로 en.js와 ja.js에서 찾는다.
// 빠진 번역과 남은 번역은 tests/i18n.mjs가 찾아낸다.
import en from './en.js';
import ja from './ja.js';
import namesEn from './names-en.js';
import namesJa from './names-ja.js';

const BOOKS = { en, ja };
const NAMES = { en: namesEn, ja: namesJa };
/** 고르는 단추에는 그 언어로 적는다. */
const LABELS = { ko: '한국어', en: 'English', ja: '日本語' };

/** 지금 언어. detect.js가 정한다. 브라우저가 아니면(시험) 한국어다. */
export const LANG = globalThis.document?.documentElement.lang || 'ko';

/** {0}, {1} 자리에 값을 넣는다. 번역은 값에 따라 달라지면 함수로 적는다(영어의 복수형). */
export const fill = (text, values) => (typeof text === 'function' ? text(...values) : text.replace(/\{(\d)\}/g, (_, i) => values[i]));

/** 한국어로 적은 글을 지금 언어로. 한국어로는 같아도 번역이 갈리는 말은 뒤에 ##과 뜻을 붙인다('해제##제단'). */
export const t = (text, ...values) => fill(BOOKS[LANG]?.[text] ?? NAMES[LANG]?.[text] ?? text.split('##')[0], values);

/** 직업, 스킬, 보스, 패턴의 이름. 같은 말이 다른 뜻으로도 쓰여서(무적, 돌진) 이름을 먼저 찾는다. */
export const tn = (name) => NAMES[LANG]?.[name] ?? t(name);

/** 코드에서 이어 붙이는 목록의 쉼표 */
export const COMMA = LANG === 'ja' ? '、' : ', ';

/** HTML에 한국어로 적힌 글과 속성 */
function translatePage() {
  for (const el of document.querySelectorAll('[data-t]')) el.innerHTML = t(el.innerHTML.trim());
  for (const el of document.querySelectorAll('[data-t-attr]')) {
    for (const name of el.dataset.tAttr.split(' ')) el.setAttribute(name, t(el.getAttribute(name)));
  }
  document.querySelector('link[rel="manifest"]')?.setAttribute('href', `./art/app.${LANG}.webmanifest`);
}

/** 고른 언어로 페이지를 새로 연다. 도감에서 보던 항목은 주소에 있어 그대로 남는다. */
function change(lang) {
  const url = new URL(location.href);
  url.searchParams.delete('lang');
  try {
    localStorage.setItem('lang', lang);
  } catch {
    url.searchParams.set('lang', lang);
  }
  history.replaceState(null, '', url);
  location.reload();
}

function addSwitches() {
  for (const box of document.querySelectorAll('[data-langs]')) {
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Language');
    box.append(...Object.entries(LABELS).map(([lang, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.lang = lang;
      button.textContent = label;
      button.setAttribute('aria-pressed', lang === LANG);
      if (lang !== LANG) button.addEventListener('click', () => change(lang));
      return button;
    }));
  }
}

if (globalThis.document) {
  if (LANG !== 'ko') translatePage();
  addSwitches();
  document.documentElement.classList.remove('translating');
}
