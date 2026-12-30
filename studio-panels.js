import {
  S,
  db,
  edit,
  selected,
  site,
  coord,
  pointName,
  shiftText,
  trackIndex,
  solveView,
  windowText,
} from "./studio-model.js";
import { linkToPlan, formats, fov, lenses, time } from "./studio-plan.js";
import { btn, active, places, diagram, ic, markBrand } from "./studio-ui.js";
import { topoCredit } from "./topography.js";

export function shell() {
  return `<div class="studio">
    <header class="mast">
      ${markBrand()}
      <div class="shoot">
        ${btn("foreground", "mountain", "전경 기준점 선택", "ridge", "<span></span>" + ic("down", 15))}
        <a class="date" data-plan href="plan.html" title="천체와 날짜 변경">${ic("moon", 18)}<span>달</span>${ic("calendar", 17)}2027. 2. 20.<small>일본 시간</small>${ic("down", 14)}</a>
      </div>
      <nav aria-label="작업 메뉴">
        <slot name="new"></slot>
        ${btn("reset", "reset", "처음 구도로 되돌리기", "icon reset")}
        ${btn("about", "info", "자료와 계산 기준", "icon about")}
        ${btn("menu", "", "모든 기능과 이전 계획", "icon menu", '<svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-width="2" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>')}
      </nav>
    </header>
    <section id="loading" aria-live="polite">
      ${ic("mountain", 35)}<h2>다누키호에서 본 후지산</h2>
      <p>지형과 달의 위치를 불러오는 중입니다.</p>
      <a href="plan.html">상세 계획 열기</a>
    </section>
    <div id="app" hidden>
      <section id="panel" aria-label="촬영 구도"></section>
      <section class="map-container" aria-label="촬영지 지도">
        <div id="map" role="group" tabindex="0" aria-label="다누키호 등고선 지도. 방향키로 이동, 더하기와 빼기로 확대와 축소">
          <canvas id="terrain" aria-hidden="true"></canvas><div id="pins"></div>
        </div>
        <button type="button" class="map-title avoid" data-do="about" aria-label="다누키호 지도와 계산 기준">${ic("map", 18)}다누키호 예시 <span></span></button>
        <div class="map-btns avoid">
          ${btn("expand", "expand", "지도 크게 보기", "icon", "", active(false))}
          <div class="north">N${ic("compass", 22)}</div>
        </div>
        <div class="zoom avoid">
          <div>${btn("zoomIn", "plus", "지도 확대", "icon")}${btn("zoomOut", "minus", "지도 축소", "icon")}</div>
          ${btn("fit", "locate", "모든 촬영지 보기", "icon")}
        </div>
        <button class="map-key avoid" type="button" data-do="details"></button>
        <button class="map-error" id="terrainNote" type="button" data-do="retry" hidden>지도 일부를 불러오지 못했습니다 · 다시 시도</button>
        <div class="bar-scale avoid"></div><small class="credit">${topoCredit}</small>
      </section>
      <section id="deck" hidden aria-label="촬영지 비교"></section>
      <section id="clock" hidden aria-label="촬영 시각"></section>
    </div>
    <dialog id="popover" aria-labelledby="popTitle">
      <header><h2 id="popTitle"></h2>${btn("close", "close", "닫기", "icon")}</header>
      <div id="body"></div>
      <slot name="menu"></slot>
      <div id="menuExtra" hidden>
        <a href="plan.html?example=fuji-m31">후지산과 M31 · 지형·건물 검사</a>
        <button type="button" data-do="reset">처음 구도로 되돌리기</button>
      </div>
    </dialog>
    <div id="notice" role="status"></div>
  </div>`;
}

const lensSelect = () =>
  `<div class="segment lenses" role="group" aria-label="초점 거리">${lenses
    .map((l) => btn("lens-" + l, "", l + " mm", "", l + "<small>mm</small>", active(S.lens === l)))
    .join("")}</div>`;

function axes() {
  return ["x", "y"]
    .map((key, i) => {
      const name = i ? "상하" : "좌우";
      return `<div class="axis">
      ${btn(key + "-", "minus", name + " 0.05도 줄이기", "step")}
      ${btn("precision", "", name + " 간격 직접 입력", "number", name + ' <b data-angle="' + key + '"></b>')}
      ${btn(key + "+", "plus", name + " 0.05도 늘리기", "step")}
    </div>`;
    })
    .join("");
}

function viewer() {
  return `<div class="frame"><div class="photo" id="photo">
    <canvas id="visual" width="1200" height="800" role="img" aria-label="표고 자료로 그린 후지산과 달의 모의 구도"></canvas>
    <div class="overlay" aria-hidden="true"><div id="line"></div>
      <div class="reticle"><i></i><span>${places[S.target]}${edit() ? ic("down", 11) : ""}</span></div>
      <div class="moon-tag"><i></i><span>달</span></div>
    </div>
    <div class="off-edge"></div>
    ${
      edit()
        ? `<button type="button" class="anchor-link" aria-label="사진에서 전경 기준점 선택" data-do="foreground"></button>
      <button type="button" id="moon" aria-label="달 위치 조절. 방향키로 0.05도, Shift와 함께 누르면 0.2도 이동" data-do="moon"></button>`
        : ""
    }
    <span class="sim">모의 구도</span>${btn("grid", "grid", "삼분할 격자", "frame-grid", "", active(S.guide))}
  </div></div>`;
}

export function editor() {
  const n = S.list.length;
  const presets = formats
    .map(([x, y, label], i) =>
      btn("preset-" + i, "", label, "", diagram(i) + label, active(S.x === x && S.y === y)),
    )
    .join("");
  const next = n
    ? btn("results", "", "촬영지 " + n + "곳 보기", "cta", "촬영지 " + n + "곳 보기" + ic("arrow", 21))
    : btn(
        "near",
        "",
        "가장 가까운 구도 적용",
        "cta",
        "가까운 구도 적용" + ic("arrow", 19),
        S.near ? "" : "disabled",
      );
  return `<div class="panel-body">
    <div class="row"><h2>${ic("aim", 22)}구도 맞추기</h2>${lensSelect()}</div>
    ${viewer()}
    <div class="row hint">
      <span>${ic("leftHand", 18)}달을 끌어 위치를 맞춰 보세요</span>
      ${btn("precision", "tune", "각도와 초점거리 직접 입력", "link", (lenses.includes(S.lens) ? "각도·초점거리" : S.lens + " mm") + " 입력")}
    </div>
    <div class="pair">${axes()}</div>
    <div class="choices">${presets}</div>
    <div class="row decision">
      ${n ? `<span>${ic("lens", 18)}가로 화각 ${fov(S.lens).toFixed(1)}°</span>` : `<span class="empty">일치 없음<br>${S.near ? shiftText(S.near.x, S.near.y) : "조건을 바꿔 보세요"}</span>`}
      ${next}
    </div>
    <a class="advanced" data-plan href="plan.html">후지산 지도에서 전경 찍기 · 날짜와 방향 변경 ${ic("next", 15)}</a>
  </div>`;
}

export function result() {
  const r = selected();
  return `<div class="panel-body">
    <div class="row">
      ${btn("edit", "left", "구도 수정", "link edit", "구도 수정")}
      <div class="segment examine" role="group" aria-label="보기 전환">
        ${btn("actual", "", "계산 구도", "", "계산 구도", active(!S.exam))}
        ${btn("goal", "", "목표 구도", "", "목표 구도", active(S.exam))}
      </div>
    </div>
    ${viewer()}
    <div class="row summary"><h2><b class="idx">${trackIndex(S.list.indexOf(r))}</b>${pointName(r.site)}</h2>
    ${btn("best", "time", "최적 시각으로 이동", "link best", "최적 " + time(r.m))}</div>
    <div class="measure" id="measure" aria-live="polite"></div>
    <div class="row end">
      ${btn("details", "info", "촬영지 상세 정보", "link", "촬영지 정보")}
      <a class="cta" data-check href="plan.html">하루 후보 찾기 ${ic("arrow", 19)}</a>
    </div>
  </div>`;
}

export function tickets() {
  const rows = S.list.map((r, i) => ({ ...r, i }));
  if (S.order === "road") rows.sort((a, b) => a.site.road - b.site.road || a.i - b.i);
  const slides = rows
    .map(({ site, i, m }) =>
      btn(
        "pick-" + site.i,
        "",
        trackIndex(i) + " " + pointName(site) + " " + time(m),
        "ticket",
        `<canvas data-small="${i}" width="300" height="200"></canvas>
        <span class="description"><b><i class="idx">${trackIndex(i)}</i>${pointName(site)}</b><strong>${time(m)}</strong><small>길까지 약 ${site.road} m</small></span>`,
        active(site.i === S.sel),
      ),
    )
    .join("");
  return `<div class="tools">
    <div class="row"><h2>촬영지 ${rows.length}곳</h2>
      <div class="pager">${btn("prevSite", "back", "이전 촬영지", "icon")}${btn("nextSite", "next", "다음 촬영지", "icon")}</div>
    </div>
    <div role="group" class="segment sort" aria-label="정렬 기준">
      ${btn("fitSort", "", "구도순", "", "구도순", active(S.order === "fit"))}
      ${btn("roadSort", "", "길 가까운 순", "", "길 가까운 순", active(S.order === "road"))}
    </div>
  </div>
  <div class="slides">${slides}</div>`;
}

export function timeline() {
  const marks = S.list
    .map((r) => `<i style="left:${(100 * (r.m - db.start)) / (db.end - db.start)}%"></i>`)
    .join("");
  return `<strong id="minuteText"></strong>
    ${btn("previous", "back", "1분 이전", "icon")}
    <div class="track"><div class="marks">${marks}</div>
      <input aria-label="촬영 시각 · 일본 시간" type="range" min="${db.start}" max="${db.end}" id="minute" value="${S.minute}">
    </div>
    ${btn("next", "next", "1분 다음", "icon")}<small>일본 시간 · 17:30 – 18:29</small>`;
}

export function ridgeDialog() {
  return `<p>달을 맞출 지점을 선택하세요. 기준점에 따라 촬영지와 시각이 달라집니다.</p>
    <div id="pick-ridge"><canvas id="ridge-photo" width="1122" height="748" aria-label="남쪽에서 본 후지산 기준점 세 곳"></canvas></div>
    <div class="target-list">${db.targets
      .map((t, i) => {
        const count = solveView(S.x, S.y, S.lens, t).list.length;
        return btn(
          "target-" + i,
          "",
          places[i] + " 선택",
          "target-row",
          `<b>${3 - i}　${places[i]}</b><small>해발 ${t.elev.toLocaleString("ko-KR")} m</small><strong>${count}곳</strong>`,
          active(i === S.target),
        );
      })
      .reverse()
      .join("")}</div>
    <a class="advanced" href="${linkToPlan(S)}#options">지도에서 다른 전경 직접 지정 ${ic("next", 16)}</a>`;
}

export function precisionDialog() {
  return `<form id="precise">
    <p>전경 기준점에서 달의 중심까지의 간격입니다. 오른쪽과 위쪽은 양수, 왼쪽과 아래쪽은 음수로 입력하세요.</p>
    <div class="pair"><label>좌우 (°)<input name="x" type="number" step="0.01" required value="${S.x}"></label>
    <label>상하 (°)<input name="y" type="number" step="0.01" required value="${S.y}"></label></div>
    <label>초점거리 (18~600 mm)<input name="mm" type="number" inputmode="decimal" min="18" max="600" step="any" required value="${S.lens}"></label>
    <p class="failure" role="alert"></p>
    <button type="button" class="cta" data-do="fitBody" hidden>간격 줄여 화면에 넣기</button>
    <button type="submit" class="cta">구도 적용</button>
  </form>`;
}

export function aboutDialog() {
  return `<h3>후지산과 달 · 다누키호</h3>
    <p>2027년 2월 20일 17:30부터 18:29까지 일본 시간 기준 1분 간격입니다. 125 m 간격의 273개 지점에서 미리 계산한 결과로 구도를 비교합니다.</p>
    <p>활성 촬영지에서 뻗는 실선은 전경 방향, 부채꼴은 렌즈의 가로 화각입니다. 점선은 전경과 차이가 큰 달의 방향입니다. 지도 핀과 작은 사진에는 각 지점의 최적 시각이 표시됩니다. 시간 막대를 옮기면 해당 시각에 맞는 핀이 초록색으로 채워집니다.</p>
    <h3>후보 선정 기준</h3>
    <p>카메라 높이 1.6 m, 36 × 24 mm 센서, 축별 허용 오차 ±0.2°입니다. 전경과 달 중심의 지형·건물 시선이 모두 통과한 지점만 남기고 수면을 제외합니다. 달 전체가 보인다는 뜻은 아닙니다.</p>
    <p>길까지의 직선거리는 지도에서 잰 값입니다. 도보 경로, 출입 허가, 수목과 날씨는 따로 확인해야 합니다.</p>
    <h3>모의 구도와 자료</h3>
    <p>산의 윤곽은 실제 표고에서 계산하고 하늘과 눈, 달 표면은 예시로 그렸습니다. 달의 모양과 빛은 촬영 당시와 다를 수 있습니다.</p>
    <p>${topoCredit} · DEM5A · 후지산 건물 자료 v1.0.0 · Astronomy Engine</p>
    <a data-plan href="${linkToPlan(S)}" class="advanced">다른 조건으로 촬영 계획 만들기 ${ic("next", 16)}</a>`;
}

export function detailsDialog() {
  const r = selected(),
    p = site();
  if (!r)
    return `<p>이 시간대에는 조건에 맞는 육상 촬영지가 없습니다. 수면 위 ${S.water}곳을 제외했습니다.</p>
    <a href="${linkToPlan(S)}" class="advanced">다른 날짜와 조건으로 찾기</a>`;
  return `<h3>${pointName(p)}</h3>
    <p>${coord(p)}　${btn("copy", "copy", "촬영지 좌표 복사", "link", "좌표 복사")}</p>
    <dl>
      <dt>일치 시간대</dt><dd>${windowText(p, r.m)} · 최적 ${time(r.m)}</dd>
      <dt>촬영 방향</dt><dd>${p.az.toFixed(1)}° · 전경까지 ${(p.distance / 1000).toFixed(2)} km</dd>
      <dt>지면 해발</dt><dd>${p.ground.toFixed(1)} m · 삼각대 1.6 m</dd>
      <dt>최적 시각의 달 중심</dt><dd>${shiftText(r.a, r.b)}</dd>
      <dt>최적 시각의 시선</dt><dd>지형·건물 통과</dd>
      <dt>가까운 길</dt><dd>직선 약 ${p.road} m · 출입 미확인</dd>
    </dl>
    <p>출발 전 현지 안내와 야간 출입 허가를 확인하세요. 지도상 길까지의 거리는 실제 이동 거리와 다릅니다.</p>
    <a class="cta" href="${linkToPlan(S, true)}">하루 후보 찾기 ${ic("arrow", 18)}</a>`;
}
