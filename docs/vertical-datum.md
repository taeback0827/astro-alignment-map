# 서로 다른 높이 기준을 쓰는 시선 검사

[오프라인 예제](../tests/vertical.test.mjs)는 한 공급처 묶음에 두 원자료를 등록해 실제 `terrain` → `sight` 경로와 `buildingRay`를 검사한다. `node --test tests/vertical.test.mjs tests/roof.test.mjs`로 실행한다.

- 공급처의 `verticalBase`는 비교 기준 자료의 ID다. 모든 원자료에 `datum`, `unit`(m, cm, ft), `reference`(absolute 또는 ellipsoid)를 넣는다. 기존 단일 기준 타일은 절대 표고 m 계약을 유지한다. 델프트 AHN과 3DBAG는 이미 NAP 기준이다.
- 타원체고는 원자료 단위를 m로 바꾸고 지오이드고를 뺀다. `geoid`에는 모델 이름, 원본·대상 기준, 해당 구역에서 유효한 상수 높이(m), 서·남·동·북 경계를 명시한다. 위치에 따라 변하는 모델을 상수로 근사하지 않는다. 예제의 +30 m는 합성 구역 전용이다.
- 각 추가 자료의 `seam.points`는 겹치는 지점별 위경도와 원자료 수치 쌍이다. `baseValue`는 기준 자료 단위, `value`는 추가 자료 단위다. 모든 잔차의 절댓값이 근거(`basis`)가 있는 `toleranceM` 이하여야 한다. 한 점이라도 실패하면 추가 자료를 보류한다. 지형을 평탄화하거나 허용치를 시선의 표고 오차에 더하지 않는다.
- `height.cellSource(lat, lon).vertical`에 원래 기준·단위, 모델과 적용 범위, 검증 잔차가 남는다. 원본 캐시는 바꾸지 않는다. 기존 공급처 간 자동 대체 제한은 유지한다.
- 지상 상대 지붕은 `scene.roofHeights`에 `reference: "ground"`, 단위, 꼭짓점별 `groundAt(x, y)`를 지정한다. 이 함수는 시선과 같은 기준으로 변환한 지면 표고(m)를 반환한다. 지면이 없으면 해당 벽은 미확인이다. 기준점과 카메라는 변환된 절대 표고(m)를 쓴다.
