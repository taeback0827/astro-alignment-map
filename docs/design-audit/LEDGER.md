# #164 검증 원장

## 2026-12-12 UTC · 기준선

- `main` b47c5b5. 제품 코드 변경 없이 별도 증거 브랜치에 보관한다. 이 브랜치는 PR이나 병합 대상이 아니다.
- 입력: `pages.txt`의 172개 슬러그와 shard-1~8의 제목 대조, 누락 0. 보편 원칙 84개와 이전 제품의 사용자 여정 구조를 검토했다. Apple HIG JSON의 accessibility, color, loading은 2026-08-06, layout은 2026-09-09 최종 수정(HTTP 200)이었다. 표본 밖의 실시간 변경 여부는 단정하지 않는다.
- `frontend`와 참고 자료에서 도구의 위계·밀도·반응형, `remove-ai-slops`에서 반복과 불필요한 표현, `visual-qa`에서 대비·조작·상태를 확인했다. 기기 고유 소재와 설치 절차를 빼고 촬영 과제로 다시 정의했다.
- `node --test`: 125/125 통과. `python -B -m unittest discover -s tests -p 'test_*.py' -v`: Chromium 78/79. `test_plan_file_preview_copy_and_cancel` 665행, 옵션 3개 기대·4개 실제, 기존 #163과 동일. 이 검사와 제품은 수정하지 않았다. Firefox·WebKit은 이 기준선에서 미실행이다.

## 캡처 방법과 판정

`python -u -m http.server 18641 --bind 127.0.0.1`로 열고 별도 Chrome 프로필에서 omowright로 조작했다. 1440×900과 터치 390×844, DPR 1. `before/<이름>-1440.png`와 `-390.png`가 한 쌍이다. 전체 문서 캡처는 1440 뷰포트에서 세로 스크롤바 15px를 제외한 1425px가 저장되기도 한다. 대화상자는 뷰포트 기준이다. 촬영 133쌍, 266장. 실제 야간 테마는 없으며 `forecast-dark`는 어두운 시스템 설정을 켠 결과다.

| 진입과 동작 | 증거 이름 | 관찰 |
|---|---|---|
| `/` → Tab → 전체 전경 → 재생·정지 → 시각 고정 → 해제 → 아침, `/?scene=wait` | lake, focus, lake-all, lake-play, lake-time, lake-empty, lake-morning, lake-wait | 첫 링크 초점 3px 확인. 임의 좌표, 작은 지점과 재생 위치는 04 참조. |
| `examples/lakeside.json` 보류 → 503, 20:15의 프레임 누락·빈 배열·손상 | lake-loading, lake-error, t386-0/1/2 | 상태 구별은 가능하나 첫 요청 실패에서 재시도 없음. |
| `plan.html` → 파일·저장 목록 → 좌표 35.36, 138.73 미리보기 → 취소 → 전경 배치 → 초점거리 0 | plan, files, library, place, place-point, placement, plan-error | 오류 설명과 필드 연결 없음. |
| 기본값 계산 → 후보 고정 → 날짜·출입·지형 펼침 | forecast, forecast-pin, forecast-dates, forecast-access, forecast-survey | 지도 표본 20px와 분산된 판정 확인. |
| 2026-12-20부터 19일, 이후 22일까지 선택 → 21일 Enter 제외 | dates-error, dates-three, dates-removed, forecast-dark | 두 폭 모두 초점 BODY. 어두운 설정에도 배경 #f7f9f8. |
| 조건 수정 → M31 → 전체 윤곽 → 건물 지붕 끝 → 확대 → 3D → 회전 180°·단면 → 합성 분지 → 취소 | m31, m31-outline, delft, roof-picker, area, area-section, area-basin | 열기 버튼으로 초점 복귀. 폰에서 대화상자 내용 966px. |
| `fuji.html` 저장 전 → 분지, 저장 후 DEM 보류 → 858.99m 평탄 응답 → 00:41의 18번째 점 → 방향·상세·높이·날짜 펼침 | fuji-empty, basin, fuji-loading, fuji, fuji-pin, fuji-direction, fuji-details, fuji-tripod, fuji-dates | 77개 버튼, 첫 칸 ArrowRight 뒤 0번 유지·Tab 뒤 1번. |
| DEM 차단 → 분지 150m 표고 누락 | fuji-error, basin-missing | 77곳 미확인과 다시 요청 노출. 차단으로 오분류하지 않음. |
| 표시된 글자의 계산 크기를 두 배로 설정 | lake-200, plan-200, fuji-200 | 문서 가로 넘침 없음. 구역 이동 내용 128px, 버튼 102px. 브라우저 전체 줌과 구별한다. |

추가 86쌍은 기존 Chromium 시나리오에서 촬영했다. `t<행>-<반복 번호>-<폭>.png`는 해당 커밋의 `tests/test_map.py`에서 그 행 실행 직전이다. 반복 번호는 0부터 센다. 실제 외부 지형이 아니라 테스트의 합성 응답이다. 재현할 때 해당 메서드의 입력·응답을 그대로 사용한다.

- 155~398: 출발·보행로·전경 중첩과 비교. 435~709: 렌즈, 저장·복제, 장소, 다른 탭, 파일 미리보기와 거부.
- 784~1072: 복수 전경·시간 고정·날짜·후보 없음. 1198~1488: 삼각대, 입체 편집, 표고 실패, 지붕과 현지 시각.
- 1517~1745: M31 판정, 단면, 촬영 방향. 1805~2080: 실측·삭제·경계·독립 전경·능선 복원.
- 2118~2456: 초 단위 달, 연사, 구도 비교, 지형 미확인. 2481~2764: 재탐색·깊이·출입·재생.
- 보조 촬영 도구에서 SVG의 `innerText`가 없어 `textContent`로 측정했다. 고정 픽셀을 사용하는 테스트는 원래 폭에서 동작 후 좁은 폭으로 전환했다. t1467, t2030, t2073, t2080, t2597, t2606 폰 사진은 이 방식으로 복구했으며 4개 시나리오 통과. 이를 폰 터치 동작 통과로 간주하지 않는다. 검사 코드와 단언은 그대로다.
- 모든 화면은 예제·시험값이다. 실측 지형 정확도, 실제 촬영 허가, 보조기기의 실제 발화는 검증 범위 밖이다.
- 종료 확인: 소유한 Chrome·Python 프로세스 0, 18641·18642 리스너 0. 두 프로필과 테스트 실패 임시 폴더 제거 후 ENOENT 확인.

## 인계와 후속 판정

`GAPS.md` 50건(H 15, M 33, L 2)을 ID 접두사별 13개로 나눈다. 공통 규칙은 02, 나머지는 해당 영역 선택자만 소유한다. 같은 문서의 다른 영역은 변경 경계를 유지한다. 각 이슈에 고정 SHA로 원본을 연결한다. PR은 같은 입력·크기·배율의 전후 사진과 항목별 결과를 요구한다. 이 기록은 수정 전 기준선이다. 소유자 병합, 각 PR의 독립 검증과 전수 재촬영, 잔여 위반 0건을 확인하기 전에는 #164를 닫지 않는다.
