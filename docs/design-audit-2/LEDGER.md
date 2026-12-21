# 검증 원장 · 디자인 감사 2차 (#196)

## 2026-12-21 · 기준선

- 기준: `main` 4d31fff. 이 원장과 `before/`는 제품 코드와 분리된 증거 브랜치 `design-audit-2-evidence`에 둔다.
- 읽은 입력: `UNIVERSAL-PRINCIPLES.md`(84개 원칙), `PERSONA-JOURNEY-IDEAL.md`(다른 제품용, 구조만 참고), 1차 `GAPS.md`·`IDEAL-STATE.md`·`PERSONAS-JOURNEYS.md`·`LEDGER.md`, #164의 13개 하위 작업(모두 병합). 1차에서 고친 항목은 다시 올리지 않았다.
- 적용한 스킬: `frontend`(Draft guard, craft floor, WCAG 표), `visual-qa`(체크리스트 A~J, 두 폭·두 테마), `remove-ai-slops`(반복·과잉), `ulw-plan`(묶음별 체크리스트), `ulw-execute`·`mass-ulw`(순서와 검증 방식).
- 하위 작업자 모델 점검 3회(st_01a298c1~c3): 모두 `chatgpt-subscription/gpt-6-luna`. 지시대로 deepseek가 아니면 이 세션에서만 작업한다.

## 촬영 방법

`capture.py`가 저장소를 임시 로컬 서버로 열고 Chromium(설치된 Chrome)으로 상태 25개 × 1440×900(DPR 1)·390×844(DPR 2, 터치) × 주간·야간을 찍는다. 외부 요청은 차단하고 국토지리원 표고 타일만 858.99 m 평탄 응답으로 대신한다. 대화상자가 열린 상태는 화면 크기, 나머지는 문서 전체를 찍는다. 야간은 `localStorage['astro-night']='on'`으로 제품의 야간 표시를 켠 결과다.

| 여정 | 상태 |
|---|---|
| J1 | lake, lake-loading(자료 보류), lake-error(503), lake-focus(Tab 4회), lake-hover(재생 위), lake-all, lake-time, lake-coords(좌표 대화상자), lake-wait |
| J2 | plan, plan-files(파일·저장 펼침), plan-place(전경 찾기, 배경 지도 차단), plan-error(초점거리 0), plan-m31 |
| J3 | forecast, forecast-pin(후보 고정), forecast-empty(시각 400, 후보 없음), forecast-m31(M31 하늘 조건) |
| J4 | forecast-panels(지형·날짜·출입·여정 펼침), fuji-loading(표고 보류), fuji, fuji-pin(18번째 칸), fuji-details(모든 패널), fuji-error(표고 차단) |
| J6 | fuji-empty(계획 없음) |

결과: 100장, 촬영 실패 0. 합계 — 낮은 대비 55, 입력 경계 미달 318, 한쪽 띠 72, 야간 밝은 면 820, 14px 미만 글자 40, 문서 가로 넘침 0. 상태별 값은 `before/summary.json`.

## 판정과 인계

- 차이 24건(`GAPS.md`), slop 11건(`SLOP.md`), 묶음 8개(`PLAN.md`).
- 각 묶음 이슈는 #196에 연결하고, PR은 같은 `capture.py`로 찍은 전후 사진과 체크리스트 측정값을 싣는다.

## 진행 기록

(각 PR의 측정·검사·CI 결과를 아래에 추가한다.)
