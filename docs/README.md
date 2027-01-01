# 문서

한국어 · [English](en/README.md) · [日本語](ja/README.md)

- [진 힐라](bosses/verus_hilla.md): 해골과 제단, 패턴 수치와 피하는 법, 이지와 익스트림
- [기본 캐릭터](jobs/basic.md): 스킬과 조작
- [아델](jobs/adele.md): 스킬, 시퀀스, 운용 (아직 웹에서는 고를 수 없습니다)

움직이는 장면은 웹의 [보스 도감](https://fff-2.github.io/maple-sim/patterns.html)과 [직업 도감](https://fff-2.github.io/maple-sim/jobs.html)에서 볼 수 있습니다.

## 공통 규칙

- 1초는 60프레임이고 시간은 모두 프레임으로 셉니다.
- 데미지 배율 1배는 쉬지 않고 때렸을 때 585초에 잡는 기준입니다. 어느 직업이든 같고, 제한시간은 600초입니다.
- 크리티컬이나 데미지 편차는 없습니다. 시드와 조작이 같으면 결과도 항상 같습니다.
- AI는 1초에 15번, 27가지 행동 중 하나를 고릅니다. 직업에 없는 행동은 고를 수 없습니다. 지금 웹에 있는 AI는 행동이 15가지일 때 학습한 것입니다.

## 수치를 고칠 때

문서의 표는 `data/*.json`에서 자동으로 만들어집니다. JSON을 고쳤으면 `python3 scripts/build_docs.py`를 실행해 주세요. 한국어, 영어, 일본어 문서의 표가 함께 바뀝니다. 표에 들어가는 말의 번역은 `scripts/docs_words.py`와 `web/i18n/names-*.js`에 있습니다. 표 밖의 설명은 언어마다 직접 고치면 됩니다.
