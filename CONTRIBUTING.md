# 기여와 검토 방법

## 처음 시작할 때

[첫 이슈](https://github.com/taeback0827/astro-alignment-map/issues/1)와 [가상 호숫가 예제](examples/README.md)를 먼저 읽어 주세요. 작업할 이슈에 맡겠다는 댓글을 남기면 중복 작업을 줄일 수 있습니다.

- 쓰기 권한이 있으면 최신 `main`에서 작업 브랜치를 만듭니다. 공개 저장소의 외부 기여자는 포크한 뒤 작업합니다.
- 첫 지도 작업에는 예를 들어 `feature/1-time-map`을 사용할 수 있습니다. PR의 대상은 이 저장소의 `main`입니다.
- 앱 구현은 첫 기여부터 시작합니다. 첫 PR에는 선택한 기술의 이유, 필요한 버전, 설치와 실행 명령, 결과 확인 방법을 README에 적어 주세요.
- 검토를 먼저 받고 싶으면 초안 PR로 열어 주세요. 이슈를 끝내는 PR에는 `Closes #1`처럼 실제 번호를, 일부만 진행한 경우에는 `Refs #1`처럼 적습니다.

## 자동 검사

`main` 대상 PR과 `main` 반영 시 [CI](https://github.com/taeback0827/astro-alignment-map/actions/workflows/ci.yml)가 실행됩니다. Actions에서 수동으로 다시 실행할 수도 있습니다. Node.js 22·24에서 구문과 계산을, Chromium·Firefox·WebKit에서 실제 페이지 동작을 검사합니다. 마지막 **CI 통합 결과**로 전부 통과했는지 확인합니다. 충돌이 있는 PR은 최신 `main`과 충돌을 해소하고 새 커밋을 푸시해 주세요.

**후지산 실자료** 작업은 공개 릴리스 ZIP을 임시 폴더에 한 번 내려받아 크기 제한과 SHA-256을 확인한 뒤 Node.js 24와 Chromium에서 실행합니다. 다운로드나 무결성 확인이 실패하면 CI도 실패합니다. 실제 배포본으로 전경을 지정하는 화면 검사는 `test_fuji_pack_`으로 시작해야 이 작업에 포함됩니다.

로컬에서는 저장소 루트에서 Node.js와 Python 3.12로 실행합니다. 브라우저 검사용 패키지는 별도 가상 환경을 권장합니다.

```sh
node --test
python -m pip install -r tests/requirements.txt
python -m playwright install chromium
python -m unittest discover -s tests -p "test_*.py" -v
```

실자료 검사에는 [후지산 ZIP](https://github.com/taeback0827/astro-alignment-map/releases/tag/fuji-data-v1.0.0)을 풀지 않고 환경 변수 `FUJI_PACK_ZIP`에 파일의 절대 경로를 지정합니다. 위 명령은 변수가 없으면 실자료 검사만 건너뜁니다. 화면 검사 중 실자료 항목만 실행하려면 `python -m unittest discover -s tests -p "test_*.py" -k test_fuji_pack_ -v`를 사용합니다. 대용량 ZIP은 커밋하지 않습니다.

다른 브라우저는 해당 엔진을 설치하고 환경 변수 `BROWSER`를 `firefox` 또는 `webkit`으로 지정합니다. UI 검사는 임시 로컬 서버와 새 브라우저 세션을 사용하고 외부 요청은 차단합니다. 실패 화면은 `test-results/`와 해당 GitHub Actions 실행의 첨부 파일에서 확인할 수 있습니다. 외부 표고 서버 응답이나 실제 촬영지 접근성은 이 검사로 확인할 수 없습니다.

## 변경을 보여 주는 방법

- **지도와 시간**　같은 확대 수준에서 전후 화면을 첨부합니다. [예제](examples/lakeside.json)의 특정 시각을 적어 두면 검토자가 같은 장면을 재현할 수 있습니다.
- **계산 결과**　위치, 날짜와 시간대, 장비 조건, 비교 근거와 허용 오차를 기록합니다. 계산에 쓴 결과 자체를 정답으로 삼지 않습니다.
- **자료 누락**　후보가 없는 경우와 아직 알 수 없는 경우를 각각 확인합니다. 앞 시각의 결과를 그대로 보여주지 않습니다.
- **외부 자료**　출처와 재배포 가능 범위를 남깁니다. 개인 촬영 좌표, 인증 정보, 원본 대용량 지형 자료는 커밋에서 제외합니다.

## 검토와 반영

검토자는 이슈의 완료 조건을 기준으로 변경 내용을 읽고, PR에 적힌 방법으로 실행해 예상 결과와 비교합니다. 지도와 계산이 함께 바뀌면 같은 위치와 시각이 양쪽에서 일치하는지 확인합니다. 실행하지 못한 항목과 수정이 필요한 부분은 PR에 구체적으로 남깁니다.

작성자가 수정하면 최신 커밋에서 실패했던 조건을 다시 확인합니다. 검토가 끝난 뒤 저장소 관리자가 병합 여부를 결정하고 연결된 이슈의 상태를 확인합니다.
