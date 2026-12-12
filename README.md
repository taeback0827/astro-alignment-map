# 사진구도 — 시간별 후보 관측지 지도

**후지산 정상 위에 안드로메다은하를 담으려면 어디서 몇 시에 찍어야 할까?**

산 정상이나 지붕 끝과 천체의 배치를 고르면, 그 구도를 담을 수 있는 범위가 시간에 따라 지도 위에서 움직이는 촬영 플래너를 만듭니다. 한 지점을 고정하면 그곳에서 기다릴 시간도 확인할 수 있습니다.

![가상의 호숫가에서 시간이 지날수록 후보 범위가 서쪽에서 동쪽으로 이동하는 세 장면](docs/lakeside.png)

청록색 면은 구도가 맞는 범위, 진한 선은 보행로와 겹치는 구간, 주황색 원은 고정한 위치입니다. 접근 근거가 있는 곳을 먼저 추천하고, 접근 여부가 불분명한 곳도 구분해서 남깁니다.

## 첫 기여

**[이슈 #1에서 시작하기](https://github.com/taeback0827/astro-alignment-map/issues/1)**

현재 저장소에는 기획안과 가상 예제 자료가 있습니다. 첫 PR의 목표는 시간 막대를 움직일 수 있는 지도 한 화면입니다. [예제 자료](examples/lakeside.json)만으로 시작할 수 있습니다. 기술 스택과 실행 방법은 첫 PR에서 정합니다.

1. 20시 10분에는 서쪽 산책로에 후보 범위가 보입니다.
2. 20시 15분에는 고정한 전망대가 범위에 들어옵니다.
3. 20시 20분에는 전망대를 그대로 둔 채 후보 범위가 동쪽으로 이동합니다.

[기획안 전문](docs/plan.md) · [예제 좌표와 예상 결과](examples/README.md) · [PR 작성과 검토 방법](CONTRIBUTING.md)

## 작업 순서

### 1단계. 시간별 후보 지도

- [#1 시간에 따라 바뀌는 영역 표시](https://github.com/taeback0827/astro-alignment-map/issues/1)
- [#2 한자리에서 가능한 촬영 시간 찾기](https://github.com/taeback0827/astro-alignment-map/issues/2)
- [#3 보행로와 접근 근거를 반영한 추천](https://github.com/taeback0827/astro-alignment-map/issues/3)

### 2단계. 후지산 촬영 구도 검증

- [#4 전경, 천체, 렌즈와 구도 오차 지정](https://github.com/taeback0827/astro-alignment-map/issues/4)
- [#5 후지산 정상과 달의 실제 정렬 및 가림 계산](https://github.com/taeback0827/astro-alignment-map/issues/5)
- [#6 M31 중심과 전체 윤곽의 차이 검증](https://github.com/taeback0827/astro-alignment-map/issues/6)
- [#7 두 자리의 눈높이 구도와 시간대 비교](https://github.com/taeback0827/astro-alignment-map/issues/7)

### 후속 작업

- [#8 건축물의 지붕 끝과 첨탑으로 탐색 확장](https://github.com/taeback0827/astro-alignment-map/issues/8)

예제는 가상의 공간과 시각을 사용합니다. 실제 촬영지 추천이나 야간 출입 가능 여부를 뜻하지 않습니다.
