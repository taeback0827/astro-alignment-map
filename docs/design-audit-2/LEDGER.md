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

| 묶음 | 이슈 | PR | 핵심 측정(수정 전 → 후) | 로컬 검사 | CI |
|---|---|---|---|---|---|
| W1 강조 버튼 | #197 | #205 병합 | 채운 버튼 4~18 → 1/화면(대화상자 +1), 48장 회귀 0 | node 134, UI 100 | 6/6 통과 |
| W7 시간대 표기 | #203 | #206 병합 | 본문 IANA 1~2건·ISO 1건 → 0 (같은 검색으로 main 대조) | node 134, UI 99 | 6/6 통과 |
| W3 후지산 야간 | #199 | #207 병합 | 야간 밝은 면 87~95 → 0(#205와 합친 상태), 입력 경계 10 → 0, 주간 diff 0 | node 134, UI 100 | 6/6 통과 |
| W2 한쪽 색 띠 | #198 | #208 병합 | stripes 72 → 0, draft-guard 5 → 1(데이터 표식) | node 134, UI 100 | 6/6 통과 |
| W8 후지산 입력·로딩 | #204 | #209 병합 | 체크 상자 중심 차 31.5px → 0, 요약 간격 0 → 16px, "Details" 제거 | node 134, UI 100 | 6/6 통과 |
| W4 촬영 계획 야간 입력 | #200 | #210 병합 | 입력 경계 23~26 → 0, 오류 1.99 → 7.98:1, 초점 1.86 → 8.35:1, 주간 diff 0 | node 134, UI 101 | 6/6 통과 |
| W5 호숫가 야간 | #201 | #211 | 좌표 입력 경계 2.03:1 → 5.66:1, 흰 버튼 0(main 병합 후), 주간 diff 0 | node 134, UI 100 | 진행 |
| W6 지도 이름표·눈금·확대 | #202 | #212 | 이름표 12 → 14px, 야간 눈금 2.54 → 16.37:1(픽셀 표본), −/+ top 차 8 → 0px | node 134, UI 100 | 진행 |

- 하위 작업자: 모델 점검 4회째(st_01a298d4)부터 openscale/deepseek-v4.1-flash. W7·W8·W6을 맡겼고 diff·화면·전체 검사를 이 세션에서 다시 실행해 확인했다. W6의 닫히는 이름표를 `display:none`으로 숨기던 측정 맞춤 규칙은 제품 결함이 아니라서 제거했다.
- 병합 순서 때문에 #208·#210·#211·#212는 같은 위치에 검사가 추가돼 `tests/test_map.py` 충돌이 났고, 두 검사를 모두 유지해 main을 병합했다.
