// 화면이 나오기 전에 언어를 정한다. 모듈보다 먼저 돌아야 해서 보통 스크립트로 둔다.
// 순서: 주소의 ?lang= → 전에 고른 언어 → 브라우저의 언어. 한국어와 일본어가 아니면 영어다.
(() => {
  const LANGS = ['ko', 'en', 'ja'];
  const known = (lang) => LANGS.includes(lang) && lang;
  const asked = known(new URLSearchParams(location.search).get('lang'));
  let kept = null;
  try {
    if (asked) localStorage.setItem('lang', asked); // 다른 페이지로 가도 이어진다
    kept = localStorage.getItem('lang');
  } catch { /* 저장이 막힌 브라우저 */ }
  const own = (navigator.languages ?? [navigator.language]).map((l) => l.slice(0, 2).toLowerCase()).find(known);
  const lang = asked || known(kept) || own || 'en';
  document.documentElement.lang = lang;
  // 한국어로 적힌 페이지가 잠깐 보이지 않게, lang.js가 글을 바꿀 때까지 숨긴다
  if (lang !== 'ko') document.documentElement.classList.add('translating');

  /** 모듈을 불러오지 못했을 때 쓰는 글 */
  window.BOOT_TEXT = {
    ko: {
      title: '실행할 수 없습니다',
      file: '파일을 직접 열면 동작하지 않습니다.\npython3 scripts/serve_web.py 를 실행한 뒤 표시되는 주소로 접속하세요.',
      main: 'main.js를 불러오지 못했습니다.',
      guide: '도감을 불러오지 못했습니다. 새로고침해 보세요.',
    },
    en: {
      title: 'The game could not start',
      file: 'Opening this file directly does not work.\nRun python3 scripts/serve_web.py and open the address it prints.',
      main: 'Could not load main.js.',
      guide: 'Couldn\'t load the guide. Try reloading the page.',
    },
    ja: {
      title: '起動できませんでした',
      file: 'ファイルを直接開いても動きません。\npython3 scripts/serve_web.py を実行し、表示されたアドレスを開いてください。',
      main: 'main.jsを読み込めませんでした。',
      guide: '図鑑を読み込めませんでした。ページを再読み込みしてください。',
    },
  }[lang];
})();
