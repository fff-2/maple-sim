# 상세 문서

| 문서 | 내용 | 움직이는 장면 |
| --- | --- | --- |
| [진 힐라](bosses/verus_hilla.md) | 해골과 제단, 패턴의 수치와 피하는 법, 익스트림 | [보스 도감](https://fff-2.github.io/maple-sim/patterns.html) |
| [기본 캐릭터](jobs/basic.md) | 이동, 스킬, 조작 | [직업 도감](https://fff-2.github.io/maple-sim/jobs.html) |
| [아델](jobs/adele.md) (준비 중) | 스킬, 시퀀스, 운용, 조작 | [직업 도감](https://fff-2.github.io/maple-sim/jobs.html) |

## 공통 규칙
- 1초는 60프레임이고, 모든 시간은 프레임 단위로 계산한다.
- 데미지 배율 1배는 어느 직업이든 쉬지 않고 때리면 585초에 클리어하는 기준이다. 제한시간은 600초다.
- 데미지에는 크리티컬이나 무작위 편차가 없다. 같은 시드와 같은 조작은 항상 같은 결과를 낸다.
- AI는 1초에 15번 행동을 고른다. 행동은 27가지이고 직업에 없는 행동은 고를 수 없다. 지금 웹의 AI는 행동이 15가지일 때 배웠다.

## 문서 고치기
표의 수치는 `data/*.json`에서 만든다. JSON을 고친 뒤 `python3 scripts/build_docs.py`를 실행한다. 표 밖의 글은 직접 고친다.
