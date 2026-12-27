# 촬영 전경 보존과 양방향 탐색 재현 (#15)

## 정상부의 네 기준을 따로 검사하기

[통합 시험](../tests/test_foreground_integration.py)은 촬영 계획 화면에서 네 전경을 입력하고, 저장한 ID를 지정해 후지산 지도를 연다. 2026-12-20 일본 시간, 달 중심, 200 mm, 오른쪽 0°·위 2°, 각 축 ±0.2°의 연습용 계획을 쓴다. 지형은 ② 앞의 둔덕과 ③ 앞의 결측을 재현한 합성 표고다. 실제 산의 가림이나 출입 가능 여부를 뜻하지 않는다.

1. 18번 표본(35.349497°, 138.852756°)을 00:41에 고정한다. ①은 일치, ②는 전경 가림, ③은 자료 부족, ④는 불일치다.
2. ③의 촬영지만 73번(35.338255°, 138.852756°)으로 옮기면 전경 시선이 통과하고 같은 시각에 일치한다.
3. ④는 18번에서 시각만 00:45로 옮기면 일치한다. 전경별 최적 시각, 지도 범례, 가림 단면, 고정 사진과 시간 막대의 표시를 대조한다. 매번 저장된 네 전경 전체가 처음과 같은지 검사한다.

## 선택한 기준과 실제 계산 입력 대조

[브라우저 시험](../tests/test_map.py)에서 다음 경로를 확인한다.

- `test_foreground_choices_survive_reorder_and_calculate_separately`는 ②·④만 선택하고 삭제·복구·순서 변경 후 다시 열어 두 번호와 독립적인 계산 결과를 대조한다.
- `test_northeast_roof_in_calculation_and_storage`는 델프트 건물 33689의 북동 끝(51.99818360°, 4.36777553°, NAP 10.771 m)을 선택한다. 33690에 가리는 자리, 높이가 누락된 자리, 시각 변경과 새로고침을 거쳐 저장 좌표와 계산에 전달된 좌표를 각각 검사한다.
- `test_explicit_roof_pin_survives_preview`와 `test_roof_view_direction_is_only_a_draft`는 미리보기 시점을 돌려도 촬영지 핀과 확정 방향이 바뀌지 않는지 확인한다.
- `test_date_map_and_exact_pin`은 12월 19~21일 달의 후보에서 촬영지를 고정하고 역산한 시간대를 선택한다. 01:11에도 같은 경도에서 일치한다. 100°로 제한하면 후보와 시간대가 모두 사라진다. [계산 시험](../tests/alignment.test.mjs)에서 280°와 100°의 양방향 판정을 직접 비교한다.

## 실행

저장소의 [테스트 환경](../README.md)을 준비한 뒤 최상위 폴더에서 실행한다.

```sh
node --test tests/alignment.test.mjs tests/foreground.test.mjs
python -m unittest -v tests.test_foreground_integration tests.test_map.MapTests.test_foreground_choices_survive_reorder_and_calculate_separately tests.test_map.MapTests.test_northeast_roof_in_calculation_and_storage tests.test_map.MapTests.test_explicit_roof_pin_survives_preview tests.test_map.MapTests.test_roof_view_direction_is_only_a_draft tests.test_map.MapTests.test_date_map_and_exact_pin
```

별도 실자료 검사에서는 `FUJI_PACK_ZIP`에 후지산 A~D v1.0.0 ZIP 경로를 지정한 뒤 `python -m unittest discover -s tests -p 'test_*.py' -k test_fuji_pack_ -v`를 실행한다. ZIP의 지형·건물 범위, 선택점 적용과 시간별 후보 변화를 확인한다. 제공 범위 밖이나 높이가 없는 건물, 수목, 현장 출입은 별도 확인이 필요하다.
