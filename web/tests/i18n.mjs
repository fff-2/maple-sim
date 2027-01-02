// 화면에 나오는 모든 한국어에 영어와 일본어 번역이 있는지 확인한다.
// 사용법: scripts/build_web.sh 실행 후  node web/tests/i18n.mjs
//         node web/tests/i18n.mjs --list   번역할 글을 JSON으로 적는다
import { readdirSync, readFileSync } from 'node:fs';
import en from '../i18n/en.js';
import ja from '../i18n/ja.js';
import namesEn from '../i18n/names-en.js';
import namesJa from '../i18n/names-ja.js';
import { fill } from '../i18n/lang.js';
import { JOBS } from '../guide/jobs-data.js';
import { GROUPS, PATTERNS } from '../guide/patterns-data.js';
import { SKILL_TEXT } from '../guide/skill-text.js';

const pkg = new URL('../pkg/', import.meta.url);
const { initSync, Sim } = await import(new URL('wasm_viewer.js', pkg));
initSync({ module: readFileSync(new URL('wasm_viewer_bg.wasm', pkg)) });

const web = new URL('../', import.meta.url);
const korean = /[가-힣]/;
const texts = new Map(); // 글 → 나오는 곳들
const names = new Map();
function need(map, text, where) {
  if (typeof text !== 'string' || !korean.test(text)) return;
  if (!map.has(text)) map.set(text, new Set());
  map.get(text).add(where);
}

// 코드의 t('...')
const files = ['game', 'draw', 'guide'].flatMap((d) => readdirSync(new URL(`${d}/`, web)).map((f) => `${d}/${f}`));
for (const file of files.filter((f) => f.endsWith('.js'))) {
  const code = readFileSync(new URL(file, web), 'utf8');
  for (const [, text] of code.matchAll(/\b(?:t|tr)\('((?:[^'\\]|\\.)*)'/g)) need(texts, JSON.parse(`"${text.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`), file);
}
// HTML의 data-t와 data-t-attr
for (const file of ['index.html', 'jobs.html', 'patterns.html', 'ai.html', 'duel.html']) {
  const html = readFileSync(new URL(file, web), 'utf8');
  for (const { index, 1: tag, 2: attrs, 3: inner } of html.matchAll(/<(\w+)((?:\s[^<>]*)?\sdata-t(?:\s[^<>]*)?)>(.*?)<\/\1>/g)) {
    // 같은 태그가 안에 있으면(<span><span></span></span>) 닫는 곳까지 이어 읽는다
    const open = index + tag.length + attrs.length + 2;
    let end = open + inner.length;
    const count = (s, re) => (s.match(re) ?? []).length;
    while (count(html.slice(open, end), new RegExp(`<${tag}\\b`, 'g')) > count(html.slice(open, end), new RegExp(`</${tag}>`, 'g'))) end = html.indexOf(`</${tag}>`, end + 1);
    need(texts, html.slice(open, end).trim(), file);
  }
  for (const [tag, list] of html.matchAll(/<[^<>]*data-t-attr="([^"]+)"[^<>]*>/g)) {
    for (const name of list.split(' ')) need(texts, tag.match(new RegExp(`\\s${name}="([^"]*)"`))[1], `${file} ${name}`);
  }
}
// 도감의 글. 장면의 단계 이름은 직업과 보스 정의를 넣어야 나온다
const boss = JSON.parse(new Sim(1, 'basic').boss_json());
const plays = (entry, where) => {
  Object.values(entry.playNames ?? {}).forEach((x) => need(texts, x, `${where} 장면 단추`));
};
const stages = (list, where) => list.forEach((s) => {
  need(texts, s.name, `${where} 단계 막대 (짧게)`);
  need(texts, s.say, `${where} 장면 위의 안내 (짧게)`);
});
for (const g of GROUPS) need(texts, g.name, '보스 도감 목록');
for (const text of ['피했을 때', '맞았을 때']) need(texts, text, '보스 도감 장면 단추');
for (const e of PATTERNS) {
  const where = `보스 도감 ${e.id}`;
  for (const key of ['name', 'summary', 'detail', 'tip', 'note', 'how', 'hit']) need(texts, e[key], `${where} ${key}`);
  e.dodge.forEach((x) => need(texts, x, `${where} 피하는 법`));
  stages(e.stages(boss), where);
}
for (const job of JOBS) {
  const cls = JSON.parse(new Sim(1, job.id).class_json());
  need(texts, job.intro, `직업 도감 ${job.id} 소개`);
  for (const g of job.groups) need(texts, g.name, '직업 도감 목록');
  for (const x of job.traits) [x.name, ...[x.text].flat(2)].forEach((s) => need(texts, s, `직업 도감 ${job.id} 기본 운영`));
  for (const e of job.entries) {
    const where = `직업 도감 ${job.id}/${e.id}`;
    for (const key of ['name', 'line', 'more', 'note']) need(texts, e[key], `${where} ${key}`);
    e.how.forEach((x) => need(texts, x, `${where} 쓰는 법`));
    plays(e, where);
    stages(e.stages(cls), where);
  }
}
for (const [job, list] of Object.entries(SKILL_TEXT)) {
  for (const [id, { line, more }] of Object.entries(list)) {
    need(texts, line, `스킬 ${job}/${id} 한 줄 설명 (전투 중에 보임)`);
    need(texts, more, `스킬 ${job}/${id} 자세한 설명`);
  }
}
for (const alt of readFileSync(new URL('guide/jobs.js', web), 'utf8').matchAll(/\.webp', '([^']+)'/g)) need(texts, alt[1], '직업 도감 그림의 대체 글');
// 데이터에 적힌 이름
for (const file of ['actions', 'class_basic', 'boss_verus_hilla', 'duel']) {
  JSON.parse(readFileSync(new URL(`../data/${file}.json`, web), 'utf8'), (key, value) => {
    if (['name', 'label', 'description'].includes(key)) need(names, value, `${file}.json ${key}`);
    return value;
  });
}

if (process.argv.includes('--list')) {
  const list = (map) => [...map].map(([text, where]) => ({ text, where: [...where] }));
  console.log(JSON.stringify({ names: list(names), texts: list(texts) }, null, 1));
  process.exit(0);
}

let failed = 0;
function check(name, ok, detail = '') {
  if (ok) return;
  failed++;
  console.log('FAIL', name, detail);
}
const numbers = (s) => (s.match(/\d+(\.\d+)?/g) ?? []).sort().join();
const slots = (s) => [...new Set(s.match(/\{\d\}/g) ?? [])].sort().join();
const tags = (s) => (s.match(/<[^>]*>/g) ?? []).join().replace(/docs\/(en|ja)\//, 'docs/').replace(/README\.(en|ja)\.md/, 'README.md');
const links = (s) => (s.match(/\[\w+\]/g) ?? []).sort().join();
function compare(lang, text, translated) {
  check(`${lang}: 번역이 있다`, translated, text);
  if (!translated) return;
  // 함수는 값에 따라 달라지는 글이라 값을 넣어 본다
  const shown = typeof translated === 'function' ? translated('{0}', '{1}', '{2}') : translated;
  check(`${lang}: 한글이 남지 않았다`, !korean.test(shown), shown);
  check(`${lang}: 값의 자리가 같다`, slots(text) === slots(shown), `${text} → ${shown}`);
  check(`${lang}: 숫자가 같다`, numbers(text.replace(/\{\d\}/g, '')) === numbers(shown.replace(/\{\d\}/g, '')), `${text} → ${shown}`);
  check(`${lang}: 태그가 같다`, tags(text) === tags(shown), `${text} → ${shown}`);
  check(`${lang}: 스킬 링크가 같다`, links(text) === links(shown), `${text} → ${shown}`);
  check(`${lang}: 값을 넣을 수 있다`, !/undefined|NaN/.test(fill(translated, [1, 2, 3])), shown);
}
const only = process.argv[2]; // 한 언어만 볼 때: en 또는 ja
for (const [lang, book, own] of [['en', en, namesEn], ['ja', ja, namesJa]]) {
  if (only && only !== lang) continue;
  for (const text of texts.keys()) compare(lang, text, book[text] ?? own[text]);
  for (const name of names.keys()) compare(lang, name, own[name]);
  for (const text of Object.keys(book)) check(`${lang}: 쓰는 글이다`, texts.has(text), text);
  for (const name of Object.keys(own)) check(`${lang}: 쓰는 이름이다`, names.has(name), name);
}
// 대전 화면의 제목 글꼴은 쓰는 글자만 남긴 것이다. 어느 글이 제목인지는 CSS가 정하므로 대전의 글을 모두 본다
const chars = JSON.parse(readFileSync(new URL('fonts/chars.json', web), 'utf8'));
for (const [text, where] of texts) {
  if (![...where].some((w) => /^(game|draw)\/duel|^duel\.html$/.test(w))) continue;
  const shown = { ko: text, ja: ja[text] ?? namesJa[text] ?? '', num: en[text] ?? namesEn[text] ?? '' };
  for (const [font, written] of Object.entries(shown)) {
    const lack = [...fill(written, [1, 2, 3])].filter((c) => c > ' ' && !chars[font].includes(c)).join('');
    check('제목 글꼴에 글자가 있다 (없으면 scripts/build_duel_fonts.py)', !lack, `duel-${font} '${lack}' ← ${text}`);
  }
}
console.log(failed ? `${failed}개 실패` : `모두 통과 (글 ${texts.size}개, 이름 ${names.size}개)`);
process.exit(failed ? 1 : 0);
