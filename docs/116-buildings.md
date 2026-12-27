## 구역별 건물 자료 관리

[촬영 계획](../plan.html)에서 **구역별 건물 자료 관리**를 펼치고 구역을 고른 뒤 **선택 구역 불러와 저장**을 누른다. 북쪽이 위인 평면도와 지붕 꼭짓점의 표고 범위를 확인한다. 저장된 구역은 다시 선택할 때 기기에서 읽는다. [암스테르담 확인 화면](116-buildings.png)

- 암스테르담은 [© 3DBAG by tudelft3d and 3DGI](https://docs.3dbag.nl/en/copyright/)의 [건물 0363100012177906](https://api.3dbag.nl/collections/pand/items/NL.IMBAG.Pand.0363100012177906) 발췌다. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)에 따라 출처를 표시하고 변환했다. AHN5 2023 기반으로 복원한 LoD2.2 모델이며 RD/NAP(EPSG:7415)를 쓴다. CityJSON 건물 부분 -0의 Solid 외피에서 내부 구멍 없는 RoofSurface 16면만 골라 각 꼭짓점에 scale과 translate를 적용하고 m 단위 소수 셋째 자리로 반올림했다. NAP 4.334–17.521 m는 발췌한 면의 범위로 첨탑이나 건물 최고점을 보장하지 않는다.
- [델프트](../examples/README.md#델프트-실지도)는 기존 예제에 포함된 자료다. 별도 저장 용량에 포함하지 않는다.
- 모의 A는 가상 지면 기준 지붕 면, B는 외곽선, C는 미지원이다. A와 B는 프로젝트의 MIT 라이선스를 따른다. B에는 높이·처마·첨탑을 생성하지 않는다.

구역을 바꾸면 진행 중인 요청을 취소한다. 앱의 저장 한도는 구역별 JSON 본문의 UTF-8 크기 합계 65,536 B다. 브라우저 내부 할당량 및 다른 자료의 크기는 제외한다. **이 구역 삭제**는 해당 자료 키만 지운다. 저장한 계획과 다른 구역은 유지한다. 이 패널은 형상 확인용이며 지면 표고·시선 판정에는 연결하지 않는다.

### 공개 자료 후보

- 일본 [지요다구 2023년도판](https://www.geospatial.jp/ckan/dataset/plateau-13101-chiyoda-ku-2023)은 [배포 목록](https://search.ckan.jp/datasets/www.geospatial.jp__ckan__dataset:plateau-13101-chiyoda-ku-2023)에 건축물 LoD1·2가 함께 기재돼 있다. [PLATEAU 이용 정책 제3항](https://www.mlit.go.jp/plateau/site-policy/)과 개별 제3자 권리를 확인하고 출처와 가공 내용을 표시해야 한다. [CityGML 표고 기준](https://www.mlit.go.jp/plateau/learning/tpc03-4/)은 EPSG:6697이다. 실제 파일의 좌표계와 건물별 RoofSurface를 확인하기 전에는 정밀 형상으로 분류하지 않는다.
- 한국 [국토교통부 GIS건물통합정보 WMS/WFS](https://www.data.go.kr/data/15123970/openapi.do)는 전국 범위이며 공공누리 제1유형(출처 표시)이다. 건물 공간정보와 건축물대장 속성을 제공한다. 개별 건물의 판본, 수직 기준, 지붕 면 LoD 및 서비스 저장 조건을 확인하기 전에는 자료를 요청하거나 저장하지 않는다.
