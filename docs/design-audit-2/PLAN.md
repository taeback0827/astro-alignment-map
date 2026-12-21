# 작업 계획 · 디자인 감사 2차

`GAPS.md` 24건을 서로 독립적인 8개 묶음으로 나눈다. 각 묶음은 PR 하나이고, 같은 파일을 만지더라도 서로 다른 규칙 블록만 소유한다(아래 "소유 범위"). 모든 측정은 `capture.py`로 수정 전후에 같은 상태·폭·테마로 다시 찍어 비교하며, 회귀 검사는 각 묶음이 소유한 화면의 기존 측정값이 나빠지지 않았는지도 함께 본다.

공통 증명 방법:

- **측정**: `python docs/design-audit-2/capture.py <폴더> <상태...>`의 JSON 필드(`edges`, `bright`, `stripes`, `filled`, `smallText`, `lowContrast`, `overflowX`).
- **자동 검사**: 각 묶음은 `tests/test_map.py`에 해당 동작을 지키는 검사를 하나 추가하거나 고친다(삽입 위치는 묶음마다 다르다).
- **시각 판정**: PR의 `docs/design-audit-2/pr-<이슈>/before|after/`에 같은 조건의 사진을 두고 본문에 나란히 놓는다. 1440·390, 주간·야간 모두.
- 전 묶음 공통 회귀 항목: 문서 가로 넘침 0px, `node --test` 통과, Chromium UI 검사 통과, CI 통과.

## W1 강조 버튼은 화면마다 하나, 선택은 ✓와 면 색으로 (G11·G12·G13)

- 소유 범위: map.css의 `button` 기본·`:hover`, `.site-header [aria-current]`; theme.css의 `main button[aria-pressed…]`, 야간 `button`·`.find` 규칙; 세 HTML의 주 동작에 `class="primary"`.
- 주 동작: 호숫가 `새 촬영 계획 시작`(실패 시 `다시 시도`), 촬영 계획 `시간별 촬영지 계산`, 결과 `이 후보 고정`, 후지산 `이 지점 고정`(계획 없음 `전경 선택하기`), 대화상자마다 확정 버튼 하나.
- 체크리스트
  1. `filled`(바탕 대비 3:1 이상으로 채운 버튼) 수가 대화상자 밖 1개, 열린 대화상자 안 1개 이하 — lake, lake-error, lake-coords, plan, plan-place, forecast-pin, fuji, fuji-pin, fuji-empty × 2폭 × 2테마. (측정 `filled`)
  2. 보조 버튼 글자 대비 4.5:1 이상, 테두리 3:1 이상 — 주간 #00534e/흰색, 야간 #99e7db/#25464c. (측정 `lowContrast` 0, 계산값 기록)
  3. 주 버튼과 보조 버튼의 높이가 같다(44px 이상). (getBoundingClientRect)
  4. 선택된 토글에 강조색 밑줄 띠가 없고 `✓`가 붙는다. 선택·비선택 너비가 같다. (box-shadow `none`, ::before 내용, 너비 비교)
  5. 현재 탭은 굵은 글자와 면 색으로 표시하고 밑줄 띠가 없다. (draft-guard 0건, 측정 `stripes`)
  6. hover·focus에서 크기 변화 없음, 초점 링 3px 유지. (lake-hover, lake-focus)
- 검사: 화면별 채운 버튼 수를 세는 UI 검사 추가.

## W2 한쪽 색 띠와 강조 테두리 제거 (G14·G15)

- 소유 범위: map.css `#load-state`, plan.css `#conflict`·`#forecast #pinText`, theme.css 출처 문단과 야간 `#pinText` 테두리, fuji.css `#verdict`.
- 체크리스트
  1. `stripes` 0 — lake-loading, lake-error, forecast, forecast-pin, forecast-panels, fuji, fuji-pin × 2폭 × 2테마.
  2. draft-guard `edge-stripe`·`accent-outline` 0건(데이터 표식 fuji.css:148 제외 기록).
  3. 실패 상태는 색 띠 대신 "불러오지 못했습니다" 문장과 `다시 시도`로 구별된다(문구·버튼 존재).
  4. 대체 구분(면 색·간격)의 대비: 상자 면과 바탕의 차이를 유지하고 글자 4.5:1 이상.
  5. 고정 판정 막대(fuji-pin)가 고정될 때 아래 내용과 1px 중립 구분선으로 나뉜다.
- 검사: 해당 요소의 border-left/inline-start 폭 0을 확인하는 검사.

## W3 후지산 화면 야간 표시 (G01~G05)

- 소유 범위: fuji.js 격자 음영 계산, fuji.css 입력·지도 바탕·비교 영역 색, dates.css 색.
- 체크리스트
  1. `bright` 0 — fuji-loading, fuji, fuji-pin, fuji-details, fuji-error, forecast-panels `-night` × 2폭.
  2. 야간 입력 경계 3:1 이상 — `edges` 0 같은 상태.
  3. 표본 격자 음영이 야간에도 "짙을수록 높은 지형"을 유지(최저·최고 칸 명도 순서 측정), 칸의 표식 대비 3:1 이상.
  4. 구도 기준 비교에 카드 안 카드가 없다(테두리 상자 1단).
  5. 주간 화면은 픽셀 단위로 이전과 같다(fuji-pin-1440-day image-diff 확인, 비교 영역 제외).
- 검사: 야간 후지산 화면의 밝은 면 0, 입력 경계 대비 3:1 검사.

## W4 촬영 계획·결과 화면 야간 입력과 비활성 버튼 (G06~G08)

- 소유 범위: plan.css의 입력·선택 상자·비활성 버튼 색(39, 42, 57, 141, 166, 310, 414~417).
- 체크리스트
  1. `edges` 0 — plan, plan-files, plan-place, plan-error, plan-m31, forecast, forecast-pin, forecast-panels `-night` × 2폭.
  2. `bright` 0 (위 상태, 지도 이름표 제외 — W6).
  3. 주간 입력 경계 3:1 이상 유지(`edges` 0 주간).
  4. 오류 입력 3px 이중 테두리가 야간에도 3:1 이상.
- 검사: 야간 촬영 계획 입력 경계 3:1 검사.

## W5 호숫가 야간 표시 (G09·G10)

- 소유 범위: map.css의 `#shortcuts`·`#cancel-point`·`.timeline` 버튼 색, `#coordinates input`, `#trip input/select`, `#access button`.
- 체크리스트
  1. 야간 흰 버튼 0 — 바탕 명도 0.35 초과 요소 없음(`bright` 0), lake, lake-all, lake-coords, lake-wait `-night` × 2폭.
  2. 좌표 대화상자 입력 경계 3:1 이상(`edges` 0).
  3. 보행로 버튼 글자 4.5:1 이상.
  4. 주간 화면 변화 없음.
- 검사: 야간 호숫가 버튼·대화상자 입력 검사.

## W6 시간별 지도의 이름표·눈금·확대 버튼 (G16~G18)

- 소유 범위: forecast.js 이름표 생성, plan.css `#geo` 눈금·확대 버튼·이름표 규칙.
- 체크리스트
  1. 이름표 글자 14px 이상(`smallText` 0) — forecast, forecast-pin, forecast-empty, forecast-panels, forecast-m31 × 2폭.
  2. 야간 이름표 바탕이 어둡다(`bright` 0)와 글자 4.5:1.
  3. 눈금 글자 대비: 야간 4.5:1 이상(`lowContrast` 0).
  4. +와 −의 top 좌표 차 0px, 가로 간격 8px.
- 검사: 확대 버튼 정렬과 이름표 크기 검사.

## W7 시간대와 시각을 읽는 말로 (G19·G20)

- 소유 범위: forecast.js:252, fuji.js:156·672·1371·1393의 표시 문자열.
- 체크리스트
  1. 화면 글자에 `/`가 들어간 IANA 이름이 없다 — forecast, fuji, fuji-pin 본문 검색 0건.
  2. 시간대는 "일본 시간 (UTC+9)"처럼 지역 이름과 UTC 차이로 표시.
  3. 고정 판정 세부의 시각은 현지 `YYYY-MM-DD HH:MM:SS`이며 `T…Z`가 없다.
  4. 줄바꿈·잘림 없음(390 야간·주간 사진).
- 검사: 표시 문자열 검사 추가.

## W8 후지산 조건 입력 배치와 불러오는 중 상태 (G21~G24)

- 소유 범위: fuji.html 상단 폼과 `#dates`, plan.html `#dates`, fuji.css 상단 폼 규칙.
- 체크리스트
  1. 탐색 시간대 선택에 보이는 레이블이 있다.
  2. 체크 상자와 이름이 한 줄(같은 중심선 ±2px), 최소·최대가 나란히, 390에서 겹침·넘침 0.
  3. 요약 문단과 첫 입력 사이 16px 이상.
  4. 불러오는 중 "Details"가 없고 날짜 패널 이름이 처음부터 보인다.
  5. 불러오는 중 빈 상자가 없고 무엇을 불러오는지 그 자리에 보인다.
- 검사: 지형 응답을 보류한 상태의 패널 이름·상태 문구 검사.

## 위임 구조

이 레인은 모델 고정 규칙에 따라 하위 작업자를 쓰지 않는다(하위 작업자 모델 점검 3회 모두 deepseek가 아님). 8개 묶음을 이 세션에서 순서대로 구현하고, 각 PR은 열자마자 CI를 감시하며 다음 묶음으로 넘어간다.
