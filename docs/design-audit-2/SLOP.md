# AI slop·프론트엔드 기준 위반 · main 4d31fff

기준: `frontend` 스킬의 Draft guard와 craft floor, `remove-ai-slops`의 반복·과잉 표현, `visual-qa` 체크리스트 B·E·F. 자동 검사는 `bun <frontend>/scripts/perfection/check-draft-guard.ts *.html *.css`(5건)와 `capture.py`의 `stripes`·`filled` 측정이다.

| ID | 위반 | 위치 | 근거 | 묶음 |
|---|---|---|---|---|
| S01 | 한쪽 색 띠: 로딩·실패 상자 4px 강조 왼쪽 테두리 | map.css:39, 45 | draft-guard edge-stripe | G14 |
| S02 | 한쪽 색 띠: 고정 위치 문장 4px 보라 왼쪽 테두리 | plan.css:396, theme.css:119 | draft-guard edge-stripe | G14 |
| S03 | 한쪽 색 띠: 지도·지형 출처 문단 3px 왼쪽 테두리 | theme.css:41~45 | 측정 stripes(#tileNote, #fujiSource) | G14 |
| S04 | 한쪽 색 띠: 후지산 고정 판정 막대 2px 강조 아래 테두리 | fuji.css:48 | draft-guard edge-stripe | G14 |
| S05 | 둥근 상자의 강조 테두리: 다른 탭 충돌 알림 2px | plan.css:245 | draft-guard accent-outline | G15 |
| S06 | 선택 상태를 강조색 밑줄 띠로 표시(둥근 버튼) | theme.css:91~95 | Draft guard "state도 포함" | G12 |
| S07 | 현재 탭을 4px 강조색 밑줄로 표시 | map.css:87~91 | Draft guard "tab 밑줄 포함" | G13 |
| S08 | 모든 버튼이 주 동작 모양(채운 강조색) | map.css:205, theme.css:132~141 | frontend Hierarchy·B1, 측정 filled 4~18 | G11 |
| S09 | 카드 안의 카드: 구도 기준 비교 | fuji.css:142 | craft floor "no card inside a card" | G04 |
| S10 | 기계 문자열: IANA 시간대, UTC ISO 시각 | forecast.js:252, fuji.js:156·672·1371·1393 | visual-qa C2 | G19·G20 |
| S11 | 브라우저 기본 영문 문구 "Details" | fuji.html:75 | 한 언어 원칙 P-32 | G23 |

## 검사했지만 해당 없음

- 홍보 문구("한눈에", "손쉽게", "간편하게", "스마트"): HTML·JS·README에서 0건.
- 이모지 아이콘, 장식 배지, 근거 없는 통계, 후기·로고, 유리·블러 효과(`backdrop-filter`), 메시 그라데이션, 모노스페이스 장식: 0건.
- 그라데이션: 예상 사진의 하늘(fuji.css:163, 237)과 미확인 사선 무늬는 데이터 표현이라 유지한다.
- 지도 눈금의 흰 글자 테두리(plan.css:365)는 지도 위 가독성용 후광이며 장식 광택이 아니다.
