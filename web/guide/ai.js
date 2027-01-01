// AI 소개 페이지. 글은 ai.html에 있고, 여기서는 번역(lang.js)과 아래로 더 있다는 표시만 켠다.
import '../i18n/lang.js';
import { watchMore } from '../game/more.js';

watchMore(document.body, document.scrollingElement);
