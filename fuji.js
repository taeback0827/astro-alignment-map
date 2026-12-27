import { readPlan, saveReference } from "./plan.js";
import { pointLabel } from "./points.js";
import { accessAt, evidenceInput } from "./access.js";
import { centerLimits, framing as cameraFraming, localMinutes, targetLabel } from "./alignment.mjs";
import { planetDateError, planetFor } from "./planets.mjs";
import { dateProgress, dateSearch, zoneLabel } from "./dates.js";
import { terrain, viewpoint, sampleAt, samplePosition, surveyGrid, alignment, buildingText, skyEdge, refineRow, sightSections, coverage, farLimit, skyLimit } from "./alignment.js";
import { surfacePanel } from "./surface-view.js";
import { terrainSourceDetail, terrainSourceText } from "./terrain-sources.js";
import { playback, minuteControls, rangesBetween, moonWindows, exposureStarts, exposureShots } from "./timeline.js";
import { skyPanel } from "./m31-sky.js";
import { starPlaces, starDetails, paintStars } from "./star-results.js";
import { minuteIndex } from "./alignment.mjs";
import { comparison } from "./compare.js";
import { compareHeight, heightsCm, visibility } from "./tripod.js";
import { profile, match } from "./foreground.js";
import { shapeMap } from "./shape-map.js";
import { pathsOf, eligibleVertex, containsEligible } from "./regions.js";
import { directionEditor } from "./direction.js";
import { delftHeight, inDelft, latLon, loadDelftGrid, roofSettings, saveRoofSettings } from "./roof.js";
import { centerSight, project, silhouette } from "./silhouette.js";
import { drawTolerance, placementEditor } from "./placement.js";
import { depthPicker } from "./depth.js";
import { lastCard, saveCard } from "./field-card.js";
import { fujiVerdict, inspectFujiSky, setupFujiData } from "./fuji-data.js";
import { ratioPanel } from "./ratio-panel.js";
import { secondaryForeground } from "./secondary.js";

const $ = selector => document.querySelector(selector);

function localText(timeZone, time) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("sv-SE", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(time).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}
const query = new URLSearchParams(location.search);
const id = query.has("point") ? Number(query.get("point")) : null;
const plan = readPlan(id);
const option = plan?.options?.points.find(p => p.active && (id === null || id === p.id));
const summary = $("#summary");
const slider = $("#minute");
const period = $("#period");
const form = $("form");
const grid = $("#grid");
const status = $("#status");
const activePoint = $("#activePoint");
const secondaryPanel = $("#secondaryPhoto");
const secondarySelect = $("#secondaryPoint");
const secondaryResult = $("#secondaryResult");
const secondaryAMark = $("#secondaryAMark");
const secondaryBMark = $("#secondaryBMark");
lastCard(readPlan);

// 형상 후보는 두 번째 전경의 단일 위치를 정의하지 않으므로 제외한다.
function secondarySupported(point) {
  return !point?.shape;
}

function clearSecondary() {
  secondaryResult.replaceChildren();
  secondaryAMark.hidden = secondaryBMark.hidden = true;
  secondaryAMark.removeAttribute("style");
  secondaryBMark.removeAttribute("style");
  secondaryBMark.removeAttribute("data-state");
  secondaryAMark.title = secondaryBMark.title = "";
}
window.addEventListener("storage", () => lastCard(readPlan));

function obstruction({ shapeBlock, blocks, gaps, first, basicM }) {
  const entry = shapeBlock ?? blocks[0]?.entry;
  if (!entry) return !gaps.length ? "가림 없음" : gaps[0].m >= basicM ? "기본 범위 가림 없음 · 원거리 미확인" : "미확인";
  const source = shapeBlock ? "같은 형상의 앞쪽 표본 가림" : first ? "첫 가림" : "최초 미확인 · 확인된 가림";
  return `${source} ${distance(entry.m)}`;
}

const distance = m => `${Number(m.toFixed(2))}\u00a0m`;

function drawSections(panel, sections, elevationM, name) {
  const view = panel.querySelector("div");
  view.replaceChildren();
  function scale(end) {
    const values = sections.flatMap(s => s.samples.flatMap(p => p.m <= end ? [p.height, p.line] : [])).filter(Number.isFinite);
    if (sections[0].shapeBlock) values.push(sections[0].shapeBlock.height);
    const low = Math.floor(values.reduce((a, b) => Math.min(a, b), elevationM));
    const high = Math.max(low + 1, Math.ceil(values.reduce((a, b) => Math.max(a, b), elevationM)));
    return { x: m => 8 + 464 * m / end, y: h => 142 - 132 * (h - low) / (high - low),
      text: `가로 0~${distance(end)} · 해발 ${low}~${distance(high)}` };
  }
  // 천체 시선을 멀리 늘려도 가까운 전경 단면은 기본 범위의 축척을 유지한다.
  const [front, sky] = [Math.min(sections[1].limit, sections[1].basicM), sections[1].limit].map(scale);
  const row = (text, tag = "div") => {
    const element = document.createElement(tag);
    element.textContent = text;
    view.append(element);
  };
  row(front.text + (front.text === sky.text ? "" : ` (${name} 단면은 ${sky.text})`) + " · " +
    (panel.id === "basin" ? "30\u00a0m 간격과 끝점 직전 검사" : "통과한 표고 셀마다 시선 최저점 검사"));
  for (const [i, { az, limit, basicM, samples, blocks, gaps, shapeBlock }] of sections.entries()) {
    const { x, y } = i ? sky : front;
    const title = i ? `${name} 중심` : "전경";
    const entry = shapeBlock ?? blocks[0]?.entry;
    const result = obstruction(sections[i]) + (entry ? ` / 해발 ${distance(entry.height)}` : "");
    row(`${title} · ${result}`, "strong");
    row(`방위 ${az.toFixed(2)}° · 검사 한계 ${distance(limit)}` +
      (i ? limit > basicM ? " (시선이 최고봉 해발 3,776\u00a0m에 닿는 거리)" : "" : ` · 선택점 해발 ${distance(elevationM)}`) + coverage(sections[i].trace));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 480 152");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `${title} 단면 · ${result}`);
    const path = (d, color, width) => {
      const line = document.createElementNS(svg.namespaceURI, "path");
      line.setAttribute("d", d);
      line.setAttribute("stroke", color);
      line.setAttribute("stroke-width", width);
      line.setAttribute("fill", "none");
      svg.append(line);
    };
    let ground = "";
    let move = true;
    for (const point of samples) {
      if (point.unknown) {
        path(`M${x(point.m)} 4v142`, "#a4afb5", 3);
      } else {
        ground += `${move ? "M" : "L"}${x(point.m)} ${y(point.height)}`;
      }
      move = point.unknown;
    }
    path(ground, "#51665f", 3);
    const ray = samples.filter(p => Number.isFinite(p.line)).map(p => `${x(p.m)} ${y(p.line)}`);
    if (!i) ray.push(`${x(limit)} ${y(elevationM)}`);
    path("M" + ray.join("L"), "#00766f", 2);
    if (!i) path(`M${x(limit)} ${y(elevationM) - 6}l6 6 -6 6 -6 -6Z`, "#5436a3", 3);
    if (entry) path(`M${x(entry.m)} ${y(entry.height) - 7}v14m-7 -7h14`, "#bf410b", 4);
    view.append(svg);
    if (samples.some(p => p.estimated)) row("윤곽 판정은 전경과 같은 표고 셀을 제외한 추정입니다.");
    if (gaps.length) row(`미확인 ${gaps.length}개 표본 · 시작 ${distance(gaps[0].m)} (표고 누락 또는 전경과 같은 셀)`);
    for (const { entry, exitM } of blocks) {
      row(`가림 표본 ${distance(entry.m)} → 이탈 ${exitM == null ? "미확인" : distance(exitM)}`);
    }
  }
  row("회녹색 지형 · 청록색 시선 · 보라 마름모 선택점 · 주황 십자 가장 가까운 확인 가림 · 회색 띠 미확인");
}

function basin() {
  const metre = 180 / (Math.PI * 6371000);
  const heights = new Map([[300, 20], [600, 0], [750, 0], [900, 80], [1200, 61.6]]);
  const m = [300, 600, 750, 1200][$("#ridge").selectedIndex];
  const elevationM = heights.get(m);
  if ($("#missing").checked) heights.set(150, NaN);
  const site = viewpoint({ latitude: m * metre, longitude: 0, radiusKm: 2, elevationM }, 0, 0,
    lat => heights.get(Math.round(lat / metre * 100) / 100) ?? 0);
  const sections = sightSections(site, { azimuth: 0, altitude: 4 }, false, 1500);
  drawSections($("#basin"), sections, elevationM, "천체");
}
$("#basin").ontoggle = $("#basin").onchange = basin;

function lighting(observer, time) {
  const sun = Astronomy.Equator(Astronomy.Body.Sun, time, observer, true, true);
  const { altitude } = Astronomy.Horizon(time, observer, sun.ra, sun.dec);
  const light = altitude >= 0 ? "낮" : altitude >= -18 ? "박명" : "밤";
  return `${light} · 태양 고도 ${altitude.toFixed(1)}°`;
}

async function load() {
  if (!plan) {
    summary.textContent = id === null ? "촬영 계획에서 전경 한 곳만 체크하세요. 유효한 계획은 자동으로 저장됩니다."
      : "삭제했거나 체크하지 않은 전경입니다. 촬영 계획에서 다시 선택하세요.";
    $(".find").hidden = false;
    return;
  }
  if (option && id !== null) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "point";
    input.value = option.id;
    form.append(input);
  }
  if (!window.Astronomy) {
    summary.textContent = "천문 계산 자료를 불러오지 못했습니다. 연결을 확인하세요.";
    return;
  }
  function fillSecondaryOptions() {
    const alternatives = (plan.options?.points ?? []).filter(point =>
      point.id !== option?.id && secondarySupported(point));
    secondarySelect.replaceChildren(new Option("사용 안 함", ""),
      ...alternatives.map(point => new Option(`${pointLabel(point)} · ID ${point.id}`, point.id)));
    secondaryPanel.hidden = true;
  }
  fillSecondaryOptions();
  let day = localMinutes(plan.date, plan.timeZone);
  let searchPlan = plan;
  const target = targetLabel(plan);
  const mode = plan.mode === "center" ? "중심" : "전체 윤곽";
  const framing = plan.target === "moon" ? `화각 검사: ${mode}` : `${mode} 판정`;
  function describePlan() {
    const limits = centerLimits(plan);
    const shape = plan.shape;
    const reference = !shape ? `전경 ${plan.latitude}°, ${plan.longitude}° / ${plan.elevationM} m`
      : shape.needsReselection ? "전경 기준점 다시 선택 필요"
      : shape.rule === "fixed" && shape.index === -1 ? "전경 채택점 고정"
      : shape.rule === "fixed" ? `전경 ${shape.vertices[shape.index] ? (shape.index + 1) + "번 꼭짓점 고정" : "지정 중"}`
      : shape.rule === "segment" ? `전경 실제 선분 ${shape.segment.start + 1}번 → ${shape.segment.end + 1}번 · ${+(shape.segment.ratio * 100).toFixed(5)}% 고정`
      : shape.rule === "position" ? `전경 윤곽의 왼쪽에서 ${shape.percent}%` : $("#rule").selectedOptions[0].text;
    summary.textContent = (option ? `${pointLabel(option)} · ` : "") +
      `${plan.date} · ${zoneLabel(plan.timeZone, day[0]?.time ?? new Date(plan.date))} · ${target} ${framing} · ${plan.focalLengthMm} mm · ` +
      `오른쪽 ${plan.offsetXDeg}° / 위 ${plan.offsetYDeg}° (좌우 ±${limits.x}° · 상하 ±${limits.y}°) · ` +
      `${reference} · 반경 ${plan.radiusKm} km` +
      (shape ? (() => {
        const paths = pathsOf(shape);
        const holes = paths.filter(path => path.role === "hole").length;
        const parts = paths.filter(path => path.role === "part").length;
        return (holes || parts ? ` · 경로 ${paths.length}개(구멍 ${holes} · 분리 ${parts})` : "") +
          (shape.excludedEdges?.length ? ` · 제외한 변 ${shape.excludedEdges.length}개` : "");
      })() : "");
    if (plan.target === "M31" && plan.mode === "outline") summary.textContent += " · 광학 타원 190′ × 60′";
    if (plan.target === "custom" && plan.mode === "outline")
      summary.textContent += ` · 입력 타원 ${plan.majorArcmin}′ × ${plan.minorArcmin}′ · 위치각 ${plan.paDeg}°`;
    if (plan.stars?.length) summary.textContent += " · 기준별과 함께 검사 · " +
      plan.stars.map(s => s.targetName + (s.role === "required" ? " (필수)" : " (참고)")).join(", ") +
      " · 건물 또는 지형 자료가 없으면 통과를 보류합니다.";
    const direction = searchPlan.dateDirection;
    if (direction) summary.textContent += ` · 전경 방위 ${direction.az}° ±${direction.width}°`;
  }
  if (!plan.shape) describePlan();
  function periods() {
    period.replaceChildren();
    for (let i = 0; i < day.length; i += 120) {
      period.add(new Option(`${day[i].label} – ${day[Math.min(i + 119, day.length - 1)].label}`, i));
    }
  }
  periods();
  const criterion = form.elements.moonCriterion;
  const phase = $("#phase"), bright = $("#brightOnly");
  const min = $("#phaseMin"), max = $("#phaseMax"), trend = $("#trend");
  const { tripodM, errorM } = form.elements;
  const tolerance = form.elements.contactToleranceDeg;
  for (const field of [tripodM, errorM, tolerance]) {
    field.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      field.blur();
    });
  }
  const moon = plan.target === "moon";
  const roof = inDelft(plan);
  const basis = $("#delftMode");
  if (plan.foreground === "building" && !roof) {
    summary.textContent = "지붕 끝 전경은 델프트 예제에서 지원합니다. 촬영 구도 설정에서 델프트 지붕 끝을 선택하세요.";
    return;
  }
  if (roof) {
    $("h1").textContent = plan.foreground === "building" ? "델프트 지붕 정렬 지도" : "델프트 전경 정렬 지도";
    const [lat, lon] = latLon([-118.39, -56.52]);
    Object.assign(form.elements.lat, { min: 51.996, max: 52, value: lat });
    Object.assign(form.elements.lon, { min: 4.365, max: 4.371, value: lon });
    const saved = roofSettings();
    $("#delftModeLabel").hidden = false;
    basis.value = saved.mode;
    tripodM.value = saved.mode === "flat" ? 1.6 : saved.tripod;
    basis.onchange = () => {
      saveRoofSettings(basis.value, saved.mode === "ground" ? tripodM.valueAsNumber : saved.tripod);
      tripodM.disabled = true;
      form.requestSubmit();
    };
    $("#spacing").textContent = "↑ 북 · 표본 간격 10 m · " + basis.selectedOptions[0].text;
  }
  criterion.value = plan.moonCriterion ?? "center";
  tolerance.value = plan.contactToleranceDeg ?? tolerance.defaultValue;
  $("#moon-rule").hidden = criterion.disabled = !moon;
  for (const field of form.querySelectorAll("[name]")) {
    if (query.has(field.name)) field.value = query.get(field.name);
  }
  if (!criterion.value) criterion.value = "center";
  function readCriterion() {
    $("#contact").hidden = tolerance.disabled = !moon || !["lower", "contour"].includes(criterion.value);
    const value = tolerance.valueAsNumber;
    if (!Number.isFinite(value) || value < Number(tolerance.min) || value > Number(tolerance.max)) {
      tolerance.value = plan.contactToleranceDeg ?? tolerance.defaultValue;
    }
    plan.moonCriterion = criterion.value;
    plan.contactToleranceDeg = tolerance.valueAsNumber;
    bright.parentElement.hidden = $("#contact").hidden;
    plan.brightOnly = !bright.parentElement.hidden && bright.checked;
  }
  $("#survey").hidden = false;
  if (moon) readCriterion();
  const direct = roof && basis.value === "direct";
  $("#low-direct").hidden = !direct;
  $("#low-controls").hidden = direct;
  tripodM.disabled = direct;
  tripodM.parentElement.hidden = direct;
  if (!form.reportValidity()) {
    status.textContent = "구역 좌표와 높이 입력을 확인하세요.";
    return;
  }
  let lat = form.elements.lat.valueAsNumber;
  let lon = form.elements.lon.valueAsNumber;
  const spacing = roof ? 10 : 250;
  let profiles;
  const resolution = () => Math.round(2 * Math.PI * 6371000 * Math.cos(lat * Math.PI / 180) / 524288);
  const dataset = () => height?.sourceAt ? "후지산 DEM Z15 · 5 m급 (DEM5A) · 빈 곳 10 m급 (DEM10B) · 건물 포함" :
    terrainSourceDetail(height) || `국토지리원 DEM Z11 수평 간격 약 ${resolution()} m`;
  if (roof) $("#sampling").textContent = "델프트 © 3DBAG · AHN5 2023 · NAP · 천체 방향 135 m · 지붕 높이 오차는 전경 설정에서 입력합니다.";
  criterion.disabled = tolerance.disabled = tripodM.disabled = errorM.disabled = true;
  let height, data, refreshTerrain, initial, sites;
  // 기본 표본은 단일 지점 기준이다. DEM 셀 제외는 profile의 윤곽 표본에만 적용한다.
  const sample = (east, south) => sampleAt({ ...plan, shape: undefined }, lat, lon, height, east, south,
    tripodM.valueAsNumber, errorM.valueAsNumber);
  const survey = () => surveyGrid(sample, spacing);
  // 전경 편집기는 지도 클릭 시 동기 조회하므로 기준점 주변 2.5 km를 미리 읽는다.
  async function prepareSites() {
    if (height.sourceAt) {
      for (let east = -2550; east <= 2550; east += 850) {
        for (let south = -2550; south <= 2550; south += 850) {
          height(...samplePosition(plan.latitude, plan.longitude, east, south));
        }
      }
    }
    let rows = survey();
    while (await height.load?.()) rows = survey();
    return rows;
  }
  if (!roof) {
    $("#loadingState").hidden = false;
    $("#fujiData").hidden = false;
    const change = () => {
      if (refreshTerrain) refreshTerrain().catch(reportError);
      else initial?.abort();
    };
    data = setupFujiData($("#fujiData"), change, center => {
      form.elements.lat.value = lat = center.lat;
      form.elements.lon.value = lon = center.lon;
      const url = new URL(location.href);
      url.searchParams.set("lat", lat);
      url.searchParams.set("lon", lon);
      history.replaceState(history.state, "", url);
      change();
    });
    await data.ready;
    // 첫 온라인 요청 도중 ZIP을 선택해도 늦은 응답으로 덮어쓰지 않는다.
    do {
      initial = new AbortController();
      try {
        height = await terrain(lat, lon, { pack: data.pack, signal: initial.signal });
        sites = await prepareSites();
      } catch (error) {
        if (!initial.signal.aborted) throw error;
      }
    } while (initial.signal.aborted);
  } else if (basis.value === "flat") {
    height = delftHeight(null, "flat");
    $("#sampling").textContent += " 평지 가정으로 지형 검사를 생략합니다.";
  } else {
    basis.disabled = true;
    const dtm = await loadDelftGrid();
    basis.disabled = false;
    height = delftHeight(dtm, basis.value, plan.cameraM);
    $("#sampling").textContent += (dtm ? " AHN 지면 0.5 m · NAP · 지붕까지 결측 구간은 미확인." :
      " AHN 지면 자료를 읽지 못해 지형 미확인.") + " 천체 방향은 표본 건물만 검사합니다.";
  }
  tripodM.disabled = direct;
  errorM.disabled = roof;
  criterion.disabled = !moon;
  tolerance.disabled = $("#contact").hidden;
  let zone = new Astronomy.Observer(lat, lon, 0);
  if (roof) sites = survey();
  function heights(site) {
    if (direct) return `카메라 해발 ${plan.cameraM} m 직접 입력 · 지상 높이 미합산`;
    if (roof && basis.value === "ground" && Number.isFinite(site.eye)) {
      return `지면 NAP ${site.ground} m + 지상 높이 ${site.tripodM} m = 카메라 NAP ${Number(site.eye.toFixed(4))} m`;
    }
    const cell = height.sourceAt ? height.sourceAt(site.lat, site.lon) : height.cellSource?.(site.lat, site.lon);
    const source = height.sourceAt ? (cell ? `${cell} · ` : "")
      : cell ? `${cell.name} ${cell.spacing} · ` : "";
    return Number.isFinite(site.eye)
      ? `${source}지면 해발 ${site.ground.toFixed(2)}\u00a0m + 지상 높이 ${site.tripodM}\u00a0m = 카메라 해발 ${site.eye.toFixed(2)}\u00a0m`
      : `지면 해발 미확인 · 지상 높이 ${site.tripodM}\u00a0m · 카메라 해발 미확인`;
  }
  function clearance(name, trace) {
    if (roof) return `${name} 방향 · ${trace.reason ?? trace.state}`;
    const gap = trace.estimated ? trace.clearanceM : Math.min(trace.clearanceM, trace.sameCellM);
    const value = trace.missing || !Number.isFinite(gap) ? "미확인" : `${gap.toFixed(3)}\u00a0m`;
    const range = trace.range === "경계" ? "경계 (통과·가림 모두 가능)" : trace.range;
    const scope = trace.estimated ? "전경 셀 제외 · 추정" : "기준";
    return `${name} 시선 여유 ${value}${trace.sources?.length ? " · " + trace.sources.join(" / ") : ""} · ${scope} ${trace.state} · ` +
      (range ? `±${errorM.valueAsNumber}\u00a0m 가정 시 ${range}` : "수직 오차 미확인");
  }
  const coordinates = s => `${s.lat.toFixed(6)}°, ${s.lon.toFixed(6)}°`;
  let selected;
  let frames, previous, calculated;
  const save = $("#saveCard");
  let evidence = [];
  const access = (i,m) => accessAt(evidence,[sites[i].lat,sites[i].lon],day[m].time);
  evidenceInput(records => {
    evidence = records;
    if (frames && !slider.disabled) show();
  });
  const surface = surfacePanel($("#surface"));
  const inspection = $("#inspection");
  let sections;
  function inspect() {
    if (!inspection.open || inspection.hidden || slider.disabled) return;
    const result = frames.get(slider.valueAsNumber)[selected];
    const site = result.anchor ?? sites[selected];
    drawSections(inspection, sections, site.point?.z ?? plan.elevationM, target);
  }
  inspection.ontoggle = inspect;
  function cameraProfile(site) {
    const shape = currentShape();
    const result = shape ? profile({ ...plan, shape }, site, height) :
      { columns: [], anchors: [site] };
    if (moon && plan.moonCriterion === "contour") {
      const vertices = plan.placement?.segment;
      if (!plan.shape && vertices?.length > 1) {
        const segment = { type: "line", source: roof ? "3dbag" : "dem", vertices, rule: "highest", percent: 0 };
        result.columns = profile({ ...plan, shape: segment }, site, height).columns;
      }
      if (!roof && plan.shape?.source !== "manual") {
        for (const { top } of result.columns) {
          const source = top.point && height.sourceAt?.(top.point.latitude, top.point.longitude);
          const cell = top.point && height.cellSource?.(top.point.latitude, top.point.longitude);
          const spacingM = height.sourceAt ? (source === "DEM5A" ? 5 : 10) : cell ? cell.spacingM : resolution();
          if (height.sourceAt && !source) top.uncertain = true;
          if (Math.atan2(spacingM / 2, top.distance) * 180 / Math.PI > plan.contactToleranceDeg) top.uncertain = true;
        }
      }
    }
    return result;
  }
  function resultAt(i, time) {
    return profiles ? match(searchPlan, profiles[i], time) : alignment(searchPlan, sites[i], time);
  }
  function heightUncertain(site, result) {
    const anchor = result.anchor ?? site;
    return !!anchor.uncertain || anchor.trace?.range === "경계" ||
      (result.trace ?? result.skyTrace)?.range === "경계";
  }
  const refine = $("#refine");
  const south = $("#south");
  const east = $("#east");
  const plot = $("#plot");
  east.onchange = () => {
    const dot = plot.children[south.selectedIndex].children[east.selectedIndex];
    plot.querySelector("[data-point]")?.removeAttribute("data-point");
    dot.setAttribute("data-point", "");
    $("#finePoint").textContent = dot.title;
  };
  plot.onclick = event => {
    const dot = event.target.closest("i");
    if (!dot) return;
    south.selectedIndex = [...plot.children].indexOf(dot.parentElement);
    east.selectedIndex = [...dot.parentElement.children].indexOf(dot);
    south.onchange();
  };
  const refineLabel = refine.textContent;
  let pendingCell;
  function clearCell() {
    pendingCell = undefined;
    refine.textContent = refineLabel;
    $("#counts").textContent = "";
    $("#fine").hidden = true;
    south.onchange = null;
    $("#finePoint").textContent = "";
    plot.replaceChildren();
    $("#section").textContent = "";
  }
  window.addEventListener("storage", event => {
    if (event.key === "shootingPlan" || event.key === null) {
      clearCell();
      location.reload();
    }
  });
  function showCell(frame, minute) {
    if (roof) return;
    clearCell();
    for (const dot of grid.querySelectorAll("[data-corner]")) dot.removeAttribute("data-corner");
    $("#cell").hidden = selected === undefined;
    if (selected === undefined) return;
    const col = Math.min(selected % 11, 9);
    const row = Math.min(Math.floor(selected / 11), 5);
    const nw = row * 11 + col;
    const corners = [nw, nw + 1, nw + 11, nw + 12];
    for (const i of corners) grid.children[i].setAttribute("data-corner", "");
    $("#extent").textContent = `${label(minute)} · 250 × 250 m · 북서 ${coordinates(sites[nw])} → 남동 ${coordinates(sites[nw + 12])}`;
    const matches = corners.filter(i => frame[i].error !== undefined).length;
    const unchecked = corners.filter(i => ["자료 부족", "반경 밖"].includes(frame[i].state)).length;
    $("#coarse").textContent = `최초 250 m 간격 · 표본 4곳 · 검사 완료 ${4 - unchecked}곳 · 일치 ${matches}곳 · ` +
      `미검사 ${unchecked}곳 · ${dataset()}`;
    refine.onclick = async () => {
      if (pendingCell) return clearCell();
      pause();
      clearCell();
      const rows = [];
      pendingCell = rows;
      try {
        for (let y = 0; y <= 250; y += 10) {
          refine.textContent = `재탐색 중 ${rows.length} / 26행 · 취소`;
          await new Promise(resolve => setTimeout(resolve, 0));
          if (pendingCell !== rows) return;
          const results = [];
          let lastYield = performance.now();
          for (let x = 0; x <= 250; x += 10) {
            const evaluate = () => {
              const site = sample((col - 5) * spacing + x, (row - 3) * spacing + y);
              const time = day[minute].time;
              const result = profiles ? match(searchPlan, cameraProfile(site), time) : alignment(searchPlan, site, time);
              return { site, result };
            };
            let { site, result } = evaluate();
            while (height.load) {
              const loading = height.load();
              if (!loading) break;
              await loading;
              if (pendingCell !== rows) return;
              ({ site, result } = evaluate());
            }
            results.push({ state: result.state, error: result.error,
              uncertain: heightUncertain(site, result), location: coordinates(site) });
            if (performance.now() - lastYield > 40) {
              await new Promise(resolve => setTimeout(resolve, 0));
              if (pendingCell !== rows) return;
              lastYield = performance.now();
            }
          }
          rows.push(refineRow(east => results[east / 10]));
        }
        const total = rows.flatMap(r => r.matches).length;
        const missing = rows.flatMap(r => r.unchecked).length;
        $("#counts").textContent = `재탐색 10 m 간격 · 표본 676곳 · 검사 완료 ${676 - missing}곳 · 일치 ${total}곳 · 미검사 ${missing}곳`;
        south.replaceChildren();
        east.replaceChildren(...rows[0].points.map(p => new Option(`${p.east} m`)));
        for (const [i, r] of rows.entries()) {
          south.add(new Option(`${i * 10} m · 일치 ${r.matches.length}곳`, i));
          const line = document.createElement("div");
          for (const p of r.points) {
            const dot = document.createElement("i");
            dot.className = p.match ? "match" : p.unknown ? "unknown" : "";
            dot.classList.toggle("uncertain", p.uncertain && !p.unknown);
            dot.title = `${p.location} · 동 ${p.east} m · 남 ${i * 10} m · ${p.state}` +
              (p.uncertain && !p.unknown ? " · 높이 불확실" : "");
            line.append(dot);
          }
          plot.append(line);
        }
        south.selectedIndex = Math.max(0, rows.findIndex(r => r.matches.length));
        south.onchange = () => {
          const i = south.selectedIndex;
          const r = rows[i];
          plot.querySelector(".current")?.classList.remove("current");
          plot.children[i].classList.add("current");
          east.onchange();
          const distances = values => values.length ? values.join(", ") + "\u00a0m" : "없음";
          const uncertain = r.points.filter(p => p.match && p.uncertain).map(p => p.east);
          const affected = uncertain.length === r.matches.length ? `전체 ${uncertain.length}곳` : distances(uncertain);
          $("#section").textContent = `서쪽 끝에서 동쪽으로\n기준 표고 일치 · ${distances(r.matches)}\n` +
            (uncertain.length ? `그중 높이 불확실 · ${affected}\n` : "") +
            `경계 오차 구간 · ${distances(r.boundaries.map(pair => pair.join("~")))}\n` +
            `미검사(자료 부족·반경 밖) · ${distances(r.unchecked)}`;
        };
        south.onchange();
        $("#fine").hidden = false;
      } catch (error) {
        if (pendingCell === rows) {
          clearCell();
          $("#counts").textContent = "재탐색을 완료하지 못했습니다. 다시 시도하세요.";
          console.error(error);
        }
      } finally {
        if (pendingCell === rows) {
          pendingCell = undefined;
          refine.textContent = refineLabel;
        }
      }
    };
  }
  let seconds = [];
  const scan = $("#scan");
  const precision = $("#precision");
  const burst = $("#burst");
  const shutter = $("#shutter");
  const sequence = $("#sequence");
  const startMinute = $("#start-minute");
  const startSecond = $("#start-second");
  const scanLabel = scan.textContent;
  let pendingScan;
  function cancelScan() {
    pendingScan = undefined;
    scan.textContent = scanLabel;
  }
  function resetScan() {
    cancelScan();
    seconds = [];
    precision.replaceChildren();
    burst.hidden = true;
    sequence.replaceChildren();
    startMinute.replaceChildren();
  }
  function stamp(s) {
    return label(Math.floor(s / 60)).replace(/^(\d\d:\d\d)(?::\d\d)?/, (_, time) =>
      `${time}:${String(Math.floor(s % 60)).padStart(2, "0")}${(s % 1).toFixed(3).slice(1).replace(/\.000$/, "")}`);
  }
  function showSequence() {
    sequence.replaceChildren();
    const duration = $("#duration").valueAsNumber;
    const count = $("#shots").valueAsNumber;
    const interval = $("#shot-spacing").valueAsNumber;
    const first = Number(startMinute.value) * 60 + startSecond.valueAsNumber;
    if (count > 1 && interval < duration) {
      sequence.textContent = "간격 오류 · 각 장의 시작 간격을 노출 시간 이상으로 설정하세요.";
      return;
    }
    const starts = exposureStarts(moonWindows(seconds).windows, duration, count, interval);
    const heading = document.createElement("strong");
    heading.textContent = "모든 장이 일치하는 첫 장 시작 · " +
      (starts.map(r => r.start === r.end ? stamp(r.start) : `${stamp(r.start)}–${stamp(r.end)}`).join(", ") || "확인된 구간 없음");
    sequence.append(heading);
    if (first + (count - 1) * interval + duration >= day.length * 60) {
      sequence.append("시각 오류 · 마지막 장 종료가 선택한 날짜를 벗어납니다.");
      return;
    }
    const shots = exposureShots(seconds, first, duration, count, interval);
    const partial = shots.flatMap((shot, i) => shot.state === "일부 일치" ? [i + 1] : []);
    if (partial.length) {
      const warning = document.createElement("b");
      warning.textContent = `일부만 일치하는 노출 · ${partial.join(", ")}번째`;
      sequence.append(warning);
    }
    shots.forEach(({ start, end, state, matched }, i) => {
      if (i && start > shots[i - 1].end) {
        const gap = document.createElement("div");
        gap.className = "gap";
        gap.textContent = `촬영 공백 ${stamp(shots[i - 1].end)}–${stamp(start)}`;
        sequence.append(gap);
      }
      const row = document.createElement("div");
      row.textContent = `${i + 1}장 ${stamp(start)}–${stamp(end)} · ${state} · 확인된 일치 ${Number(matched.toFixed(3))}초`;
      sequence.append(row);
    });
    drawSequence(shots);
  }
  shutter.oninput = () => sequence.replaceChildren();
  shutter.onsubmit = event => {
    event.preventDefault();
    showSequence();
  };
  function showScan() {
    const { checked, windows, missing, blocked } = moonWindows(seconds);
    precision.replaceChildren();
    function line(text) {
      const row = document.createElement("div");
      row.textContent = text;
      precision.append(row);
    }
    const spans = ranges => ranges.map(r => `${stamp(r.start)}–${stamp(r.end)}`).join(", ");
    line("1초 간격 · 검사 완료 " + (spans(checked) || "없음"));
    if (blocked.length) line("전경·천체 가림 " + spans(blocked));
    if (missing.length) line("자료 부족 · 미확인 " + spans(missing));
    if (checked.length && !windows.length) line("검사한 범위에서 일치 없음");
    for (const { start, best, end, startKnown, endKnown } of windows) {
      const from = startKnown ? "시작" : "시작 미확인 · 첫 일치";
      const to = endKnown ? "종료" : "마지막 일치";
      line(`${from} ${stamp(start)} · 최소 오차 ${stamp(best)} · ${to} ${stamp(end)}` +
        (endKnown ? "" : " · 종료 미확인"));
    }
    if (!startMinute.length) {
      day.forEach(({ label }, i) => startMinute.add(new Option(label, i)));
    }
    const first = windows[0]?.start ?? Number(slider.value) * 60;
    startMinute.value = Math.floor(first / 60);
    startSecond.value = first % 60;
    burst.hidden = false;
    if (shutter.checkValidity()) showSequence();
  }
  scan.onclick = async () => {
    if (pendingScan) return cancelScan();
    if (!moon || selected === undefined) return;
    pause();
    const first = Number(slider.min) * 60;
    const until = (Number(slider.max) + 1) * 60;
    const midnight = day[0].time.getTime() - day[0].time.getUTCSeconds() * 1000;
    const batch = [];
    pendingScan = batch;
    let lastPaint = performance.now();
    try {
      for (let s = first; s < until; s++) {
        const time = new Date(midnight + s * 1000);
        let result = resultAt(selected, time);
        let loading;
        while ((loading = height.load?.())) {
          await loading;
          if (pendingScan !== batch) return;
          result = resultAt(selected, time);
        }
        batch.push(result.state === "자료 부족" ? undefined :
          result.state.endsWith("가림") ? result.state : result.error ?? null);
        if (performance.now() - lastPaint > 32) {
          scan.textContent = `탐색 중 ${Math.floor(100 * batch.length / (until - first))}% · 취소`;
          await new Promise(resolve => setTimeout(resolve, 0));
          if (pendingScan !== batch) return;
          lastPaint = performance.now();
        }
      }
      // 취소된 구간의 일부만 이전 검사에 섞이지 않도록 완료 후 반영.
      batch.forEach((value, index) => { seconds[first + index] = value; });
      showScan();
    } catch (error) {
      reportError(error);
    } finally {
      if (pendingScan === batch) cancelScan();
    }
  };
  const label = m => day[m].label;
  const { jump, pause } = playback(slider, $("#play"), show);
  const steps = minuteControls(slider, jump);
  steps.box.addEventListener("focusin", pause);
  slider.closest(".controls").append(steps.box);
  const showSky = plan.target === "M31" && skyPanel($("#m31Sky"), jump);
  const updateDepth = !roof && depthPicker(plan, pause, point => {
    if (!form.reportValidity()) return;
    const next = structuredClone(plan);
    delete next.shape;
    Object.assign(next, point);
    if (saveReference(next, option?.id, "국토지리원 DEM 단면")) form.requestSubmit();
    else $("#depthInfo").textContent = "저장하지 못해 기존 전경을 유지했습니다.";
  });
  const { sensorWidthMm: width, sensorHeightMm: heightMm, focalLengthMm: focal } = plan;
  const lens = cameraFraming(plan);
  const editor = moon && {
    single: $("#editPhoto"),
    mount(dialog, entries, reopen) {
      return placementEditor(dialog, entries, reopen, plan, (i, m, canvas) => {
        const result = frames.get(m)[i];
        return { result, anchor: result.anchor ?? sites[i], rays: layers.get(canvas)?.rays,
          columns: profiles?.[i].columns };
      }, async (draft, candidate, minute) => {
        const nextDay = draft.date === plan.date ? day : localMinutes(draft.date, plan.timeZone);
        const nextMinute = nextDay === day ? minute :
          nextDay.findIndex(row => row.label === label(minute).replace(/^(..:..):../, "$1"));
        if (nextMinute < 0) throw new Error("선택한 날짜에 이 현지 시각이 없습니다.");
        if (candidate && plan.shape) {
          const point = plan.shape.vertices[candidate.index];
          if (!Number.isInteger(candidate.index) || !point || !eligibleVertex(plan.shape, candidate.index) ||
              !containsEligible(plan.shape, point)) {
            throw new Error("제외된 기준점입니다. 다른 기준점을 선택하세요.");
          }
          draft.shape = { ...plan.shape, rule: "fixed", index: candidate.index };
          delete draft.shape.segment;
          delete draft.shape.pin;
          delete draft.shape.needsReselection;
        } else if (candidate) {
          const [latitude, longitude, elevationM] = candidate.point;
          Object.assign(draft, { latitude, longitude, elevationM });
        }
        const source = candidate && !plan.shape ? "눈높이 사진" : null;
        if (!saveReference({ ...plan, ...draft }, option?.id, source, draft.placement)) {
          throw new Error("저장할 수 없어 기존 구도를 유지했습니다.");
        }
        Object.assign(plan, draft);
        clearDates();
        if (nextDay !== day) {
          day = nextDay;
          if (!dates.includes(plan.date)) {
            dates = [plan.date];
            searchPlan = plan;
            dateSearch($("#dates"), plan.date, selectDates, date => planetDateError(plan.target, date));
            $("#dayMap").replaceChildren();
          }
          markDay();
          periods();
          period.value = Math.floor(nextMinute / 120) * 120;
        }
        if (draft.shape) {
          $("#rule").value = "fixed";
          $("#anchor").value = candidate.index;
          $("#selectionState").textContent = "";
        } else if (candidate) sites = survey();
        criterion.value = plan.moonCriterion;
        tolerance.value = plan.contactToleranceDeg;
        readCriterion();
        resetScan();
        previous = undefined;
        $("#storage").textContent = "";
        await calculate(nextMinute);
      });
    },
  };
  const photoAxes = `기울기 ${plan.rollDeg ?? 0}° (카메라 시계 방향 +) · 좌우·상하는 수평 구도 기준(오른쪽·위 +) · 흰 점선은 고도 0°`;
  const compare = comparison(slider, pause, label,
    () => `${plan.date} · ${zoneLabel(plan.timeZone, day[0]?.time ?? new Date(plan.date))} · 센서 ${width} × ${heightMm} mm · ${focal} mm · ` +
    `${photoAxes} · 전경 기준점(+), ${target} 중심(노란 점) · ${framing} · ` +
    (moon ? "회색 테두리는 전체 원반, 금색 호는 밝은 가장자리, 흰 선은 명암 경계입니다. " :
      plan.target === "custom" ? (plan.majorArcmin ? "입력한 타원을 표시합니다. " : "점으로 표시합니다. ") :
      planetFor(plan.target) ? "행성은 중심만 표시합니다. " : "M31은 중심 표식과 추정 타원입니다. ") +
      "선택한 탐색 시간대 안에서만 비교합니다.", editor || undefined);
  const layers = new WeakMap();
  // 고정 사진과 연속 촬영 경로가 공유하는 마지막 완성 지형 한 장
  let lastTerrain;
  function centerPosition(site, result) {
    const point = project(site, { az: result.azimuth, alt: result.altitude }, focal, lens);
    if (!point) return {};
    const x = 50 + 100 * point[0] / width;
    const y = 50 + 100 * point[1] / heightMm;
    return x >= 0 && x <= 100 && y >= 0 && y <= 100 ? { x, y } : {};
  }
  function drawSequence(shots) {
    const time = s => new Date(day[0].time.getTime() + Math.round(s * 1000));
    const first = resultAt(selected, time(shots[0].start));
    const anchor = first.anchor ?? sites[selected];
    if (!anchor.observer) {
      sequence.append("촬영지 자료 부족 · 경로 미확인");
      return;
    }
    const photo = document.createElement("div");
    photo.className = "photo";
    photo.style.aspectRatio = `${width} / ${heightMm}`;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "첫 장 시작의 달과 고정 방향에서 본 중심·원반 가장자리 경로");
    photo.append(canvas);
    sequence.append(photo);
    const disk = new Path2D();
    paint(canvas, selected, first, showSequence, disk);
    const scale = 960 / Math.max(width, heightMm);
    const pixel = direction => project(anchor, direction, focal * scale, lens);
    const ctx = canvas.getContext("2d");
    const paths = [];
    // 전경 구간에서 최적 기준점이 바뀌어도 첫 장의 광축을 유지한다.
    function trace(start, end, gap) {
      const tracks = Array.from({ length: 5 }, () => new Path2D());
      for (let s = start; ; s = Math.min(end, s + 1)) {
        const r = s === shots[0].start ? first : alignment(plan, anchor, time(s));
        const points = [pixel({ az: r.azimuth, alt: r.altitude })];
        for (let j = 0; j < 4; j++) points.push(pixel(skyEdge(anchor, r, j * Math.PI / 2)));
        points.forEach((point, j) => {
          if (point) tracks[j].lineTo(...point);
        });
        if (s === end) break;
      }
      paths.push({ tracks, gap });
    }
    shots.forEach(({ start, end }, i) => {
      if (i && start > shots[i - 1].end) trace(shots[i - 1].end, start, true);
      trace(start, end, false);
    });
    function overlay(c, zoom) {
      for (const { tracks, gap } of paths) {
        c.setLineDash(gap ? [3 / zoom, 3 / zoom] : []);
        tracks.forEach((path, j) => {
          c.strokeStyle = "#102c40";
          c.lineWidth = 5 / zoom;
          c.stroke(path);
          c.strokeStyle = gap ? "#fff" : j ? "#65fff2" : "#ff7858";
          c.lineWidth = 3 / zoom;
          c.stroke(path);
        });
      }
    }
    const center = pixel({ az: first.azimuth, alt: first.altitude });
    const end = shots.at(-1).end;
    // 수 초의 이동은 원본 사진에서 한 화소보다 작아 확대도에 다시 투영한다.
    const zoom = 200 / (scale * focal * Math.tan(first.radiusDeg * Math.PI / 180));
    const enlarge = center && zoom > 2 && end - shots[0].start <= 60 &&
      Math.abs(center[0]) < canvas.width / 2 && Math.abs(center[1]) < canvas.height / 2;
    if (enlarge) {
      const detail = document.createElement("canvas");
      detail.width = detail.height = 640;
      detail.setAttribute("aria-label", "첫 장의 달 중심 부근 경로 확대");
      const c = detail.getContext("2d");
      c.translate(320, 320);
      c.scale(zoom, zoom);
      c.translate(-center[0], -center[1]);
      c.beginPath();
      c.rect(-canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
      c.clip();
      c.fillStyle = "#ffcd63";
      c.fill(disk);
      c.drawImage(layers.get(canvas).layer, -canvas.width / 2, -canvas.height / 2);
      overlay(c, zoom);
      sequence.append(detail);
    }
    overlay(ctx, 1);
    const legend = document.createElement("p");
    legend.textContent = "첫 장 시작 기준 · 주황은 중심, 민트는 상하좌우 가장자리, 흰 점선은 촬영 공백입니다. 가려진 경로도 표시합니다." +
      (enlarge ? " 오른쪽 또는 아래는 달 주변 확대입니다." : "");
    sequence.append(legend);
  }
  const preview = $("#preview");
  function paint(canvas, i, r, refresh, disk = new Path2D()) {
    const a = r.anchor ?? sites[i];
    const photo = canvas.closest(".photo");
    photo.classList.toggle("obscured", a.foreground === "가림");
    photo.style.setProperty("--scene-angle", `${-(plan.rollDeg ?? 0)}deg`);
    photo.style.setProperty("--frame-x", `${plan.frameX ?? 50}%`);
    photo.style.setProperty("--frame-y", `${plan.frameY ?? 50}%`);
    canvas.hidden = !a.observer;
    if (!canvas.closest(".plane")) {
      let box = canvas.parentElement.querySelector(".tolerance");
      if (!box) {
        box = document.createElement("div");
        box.className = "tolerance";
        canvas.after(box);
      }
      if (canvas.hidden) box.hidden = true;
      else drawTolerance(box, plan, r.target ?? { x: plan.offsetXDeg, y: plan.offsetYDeg });
    }
    if (canvas.hidden) return r.state === "반경 밖" ? "반경 밖 · 윤곽 미검사" : "카메라 또는 기준점 자료 부족 · 윤곽 미확인";
    const scale = 960 / Math.max(width, heightMm);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(heightMm * scale));
    const ctx = canvas.getContext("2d");
    const x0 = canvas.width / 2, y0 = canvas.height / 2;
    ctx.translate(x0, y0);
    const pixel = direction => project(a, direction, focal * scale, lens);
    ctx.fillStyle = ctx.strokeStyle = "#ffcd63";
    ctx.lineWidth = 2;
    let connected = false, complete = true;
    for (let j = 0; r.ellipse !== null && j <= 120; j++) {
      const p = pixel(skyEdge(a, r, j * Math.PI / 60));
      if (p) {
        if (connected) disk.lineTo(...p);
        else disk.moveTo(...p);
      }
      connected = !!p;
      complete &&= connected;
    }
    if (moon && complete) {
      const { fraction, angle } = r.light;
      ctx.save();
      ctx.clip(disk);
      ctx.fillStyle = fraction === 1 ? "#ffcd63" : "#293948";
      ctx.strokeStyle = "#bfccd5";
      ctx.fill(disk);
      ctx.stroke(disk);
      if (angle !== null) {
        const arc = new Path2D(), boundary = new Path2D();
        // 태양 방향을 +x로 놓고 반원의 x만 줄이거나 뒤집어 명암 경계를 만든다.
        for (let j = 0; j <= 60; j++) {
          const t = (j - 30) * Math.PI / 60;
          const x = (1 - 2 * fraction) * Math.cos(t), y = Math.sin(t);
          const limb = pixel(skyEdge(a, r, angle + t));
          const terminator = pixel(skyEdge(a, r, angle + Math.atan2(y, x), Math.hypot(x, y)));
          if (limb) arc.lineTo(...limb);
          if (terminator) boundary.lineTo(...terminator);
        }
        const lit = new Path2D(arc);
        lit.addPath(boundary);
        ctx.fillStyle = ctx.strokeStyle = "#ffcd63";
        ctx.fill(lit, "evenodd");
        ctx.stroke(arc);
        ctx.strokeStyle = "#fff8de";
        ctx.lineWidth = 1.5;
        ctx.stroke(boundary);
      }
      ctx.restore();
    } else ctx.stroke(disk);
    let scene = layers.get(canvas);
    // 단면과 같은 한계를 쓰되 시각을 옮길 때마다 다시 그리지 않도록 20 km 단위로 올린다.
    let limitM = farLimit(a, r.altitude);
    if (scene?.anchor !== a || scene.limitM < limitM) {
      if (limitM > skyLimit(a)) limitM = Math.ceil(limitM / 20000) * 20000;
      scene = lastTerrain?.anchor === a && lastTerrain.limitM === limitM
        ? lastTerrain
        : { anchor: a, limitM, ...silhouette(a, canvas.width, canvas.height, focal * scale, lens, limitM) };
      layers.set(canvas, scene);
    }
    ctx.drawImage(scene.layer, -x0, -y0);
    // 천정 방향과 직교하는 센서 위 직선이 고도 0°다.
    const alt = a.alt * Math.PI / 180;
    const [nx, ny, nz] = lens.rotate(0, Math.cos(alt), Math.sin(alt));
    const norm = Math.hypot(nx, ny);
    const horizon = focal * scale * nz / norm;
    const diagonal = Math.hypot(x0, y0);
    if (Math.abs(horizon) <= diagonal) {
      ctx.save();
      ctx.strokeStyle = "#ffffffaa";
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      const end = d => [(ny * d - nx * horizon) / norm, (nx * d + ny * horizon) / norm];
      ctx.moveTo(...end(-diagonal));
      ctx.lineTo(...end(diagonal));
      ctx.stroke();
      ctx.restore();
    }
    for (const { top } of profiles?.[i].columns ?? []) {
      if (top.foreground !== "통과") continue;
      const p = pixel(top);
      if (!p) continue;
      const [x, y] = p;
      ctx.fillStyle = "white";
      ctx.fillRect(x - 3, y - 3, 6, 6);
      if (top.uncertain) {
        const margin = Math.max(6, scale * focal * (top.heightErrorM ?? plan.shape?.errorM ?? 0) / top.distance);
        ctx.strokeStyle = "#91d2c9";
        ctx.beginPath();
        ctx.moveTo(x - 3, y + margin);
        ctx.lineTo(x + 3, y - margin);
        ctx.stroke();
      }
    }
    paintStars(ctx, r.group ?? r.previewGroup, pixel);
    const sampling = roof ? "" : ` · ${dataset()} · 사진 표시용 방위 ${scene.rays.length}개`;
    const estimate = roof && plan.shape?.source === "manual" ? " · 입력 높이의 흰 점은 추정 형상" : "";
    const front = a.trace?.reason ?? a.trace?.state ?? a.foreground;
    const center = centerSight(a, r, moon && plan.moonCriterion === "lower");
    const loading = height.load?.();
    if (canvas === preview) save.disabled = !!loading;
    if (loading) {
      loading.then(() => {
        if (!canvas.isConnected || layers.get(canvas) !== scene || slider.disabled) return;
        layers.delete(canvas);
        refresh();
      }).catch(reportError);
      return "시선 방향 표고를 읽는 중";
    }
    if (scene.rays.length) lastTerrain = scene;
    const scope = height.sourceAt ? "지형 단면 · 건물 판정은 상세에서 확인 · " : "";
    return `${r.frame} · ${scene.caption}${sampling}${estimate} · ${scope}전경 시선 ${front}${coverage(a.trace)} · ${target} 중심 시선 ${center}`;
  }
  function errors(r, site) {
    const axes = `정렬 오차 좌우 ${(r.x - (r.target?.x ?? plan.offsetXDeg)).toFixed(3)}° / 상하 ${(r.y - (r.target?.y ?? plan.offsetYDeg)).toFixed(3)}°`;
    if (!moon) return axes;
    const { fraction, angle, trend } = r.light;
    const center = project(site, { az: r.azimuth, alt: r.altitude }, focal, lens);
    const edge = angle === null ? null : project(site, skyEdge(site, r, angle), focal, lens);
    const direction = center && edge ? Math.atan2(center[1] - edge[1], edge[0] - center[0]) * 180 / Math.PI : null;
    const change = trend === "waxing" ? "차오름" : trend === "waning" ? "기울어감" : "전환점";
    return `밝은 면적 ${(fraction * 100).toFixed(2)}% · ${change} · ` +
      (direction !== null ? `밝은 쪽 ${direction.toFixed(1)}° (사진 오른쪽 0°, 위 +90°)` :
        angle === null ? "밝은 방향 없음" : "사진 방향 밖") +
      (r.phaseExcluded ? " · 달 모양 조건 밖" : "") +
      (r.brightContact === undefined ? "" : r.brightContact ? " · 밝은 호" : " · 어두운 가장자리") +
      ` · ${criterion.selectedOptions[0].text} 기준 · ${axes} (중심${plan.moonCriterion === "lower" ? " 참고" : ""} ${r.centerMatch ? "통과" : "벗어남"}) · ` +
      `중심 각거리 ${r.separationDeg.toFixed(4)}° / 각반지름 ${r.radiusDeg.toFixed(4)}° · ` +
      `원반 ${r.overlap ? "포함" : "분리"} · 아래 끝까지 ${r.lowerErrorDeg.toFixed(4)}°` +
      (plan.moonCriterion === "lower" ? ` · 목표 간격 ${r.target.gap.toFixed(4)}° · 오차 ${r.contactErrorDeg.toFixed(4)}° (허용 ${plan.contactToleranceDeg}°)` : "") +
      (plan.moonCriterion === "contour" ? r.contact ?
        ` · 윤곽 간격 ${r.contact.gap.toFixed(4)}° / 목표 ${r.target.gap.toFixed(4)}° ±${plan.contactToleranceDeg}°` :
        " · 윤곽 접촉 미확인" : "");
  }
  const low = $("#low");
  const lowForm = $("#low-form");
  const lowResults = $("#low-results");
  let comparisons = [];
  function clearLow() {
    comparisons = [];
    lowResults.replaceChildren();
  }
  low.ontoggle = () => {
    if (!low.open) clearLow();
  };
  lowForm.oninput = form.oninput = clearLow;
  lowForm.onsubmit = event => {
    event.preventDefault();
    clearLow();
    if (direct || selected === undefined || slider.disabled) return;
    const values = Object.fromEntries([...new FormData(lowForm)]
      .filter(([, value]) => value !== "").map(([key, value]) => [key, Number(value)]));
    let samples;
    try {
      samples = heightsCm(values);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      lowResults.textContent = error.message;
      return;
    }
    if (!samples.length) {
      lowResults.textContent = "장비 범위에 들어가는 표본이 없습니다.";
      return;
    }
    pause();
    const fixed = sites[selected];
    const times = day.slice(+slider.min, +slider.max + 1).map(entry => entry.time);
    const settings = { ...searchPlan, shape: currentShape() };
    comparisons = samples.map(cm => {
      const camera = viewpoint(plan, fixed.lat, fixed.lon, height, cm / 100, fixed.errorM);
      return { cm, camera, ...compareHeight(settings, camera, times) };
    });
    showLow(slider.valueAsNumber);
  };
  function showLow(minute) {
    if (!comparisons.length) return;
    const first = +slider.min;
    lowResults.replaceChildren(`${label(first)}~${label(+slider.max)} · 1분 간격 · 표시한 높이만 검사했습니다. ` +
      "입력 간격은 표고 정확도가 아닙니다.");
    for (const { cm, camera, results, ranges } of comparisons) {
      const row = document.createElement("div");
      const title = document.createElement("strong");
      const r = results[minute - first];
      title.textContent = `${cm} cm · ${label(minute)} · ${visibility(plan, camera, r)}`;
      row.append(title, Number.isFinite(r.x)
        ? `오차 좌우 ${(r.x - plan.offsetXDeg).toFixed(3)}° / 상하 ${(r.y - plan.offsetYDeg).toFixed(3)}°`
        : `오차 미확인 · ${r.state}`);
      if (!ranges.length) row.append(results.some(value => value.state === "자료 부족")
        ? " · 미확인 구간 있음" : " · 일치 구간 없음");
      for (const { start, best, end, distance } of ranges) {
        const line = document.createElement("div");
        line.textContent = `시작 ${label(first + start)} · 최적 ${label(first + best)} (${distance.toFixed(3)}°) · ` +
          `종료 ${label(first + end)} · ${visibility(plan, camera, results[best])}`;
        row.append(line);
      }
      lowResults.append(row);
    }
  }
  const sampleRow = $("#sampleRow"), sampleCol = $("#sampleCol");
  const sampleList = document.createElement("select");
  sampleList.id = "sampleList";
  sampleList.setAttribute("aria-label", "표본 번호와 판정으로 고정");
  sampleList.add(new Option("고정 없음", ""));
  for (const i of sites.keys()) sampleList.add(new Option("", i));
  sampleList.onchange = () => {
    if (sampleList.value === "") $("#clear").click();
    else grid.children[sampleList.value].click();
  };
  const sampleLabel = document.createElement("label");
  sampleLabel.append("표본 번호와 판정으로 고정", sampleList);
  $("#sampleInfo").before(sampleLabel);
  for (let i = 1; i <= 7; i++) sampleRow.add(new Option(`${i}행`));
  for (let i = 1; i <= 11; i++) sampleCol.add(new Option(`${i}열`));
  let cursor = 0;
  const position = i => `${Math.floor(i / 11) + 1}행 ${i % 11 + 1}열`;
  function pointTo(i) {
    grid.children[cursor].tabIndex = -1;
    cursor = i;
    grid.children[i].tabIndex = 0;
    sampleRow.selectedIndex = Math.floor(i / 11);
    sampleCol.selectedIndex = i % 11;
    const pin = selected === undefined ? "고정 없음" : `고정 ${position(selected)}`;
    $("#sampleInfo").textContent = `${pin} · 탐색 ${position(i)} · ${grid.children[i].title}`;
  }
  function gridDetails(open) {
    $("#gridNumbers").hidden = !open;
    $("#gridDetails").setAttribute("aria-expanded", open);
  }
  $("#gridDetails").onclick = () => gridDetails($("#gridNumbers").hidden);
  sampleRow.onchange = sampleCol.onchange = () => pointTo(sampleRow.selectedIndex * 11 + sampleCol.selectedIndex);
  $("#pinSample").onclick = () => grid.children[cursor].click();
  grid.onkeydown = event => {
    const row = Math.floor(cursor / 11), col = cursor % 11;
    const next = {
      ArrowLeft: col ? cursor - 1 : cursor, ArrowRight: col < 10 ? cursor + 1 : cursor,
      ArrowUp: cursor - (row > 0 ? 11 : 0), ArrowDown: cursor + (row < 6 ? 11 : 0),
      Home: cursor - col, End: cursor - col + 10,
      Escape: selected ?? cursor,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    grid.children[next].focus();
  };
  function shadeCell(dot, site) {
    const shade = Math.max(55, 98 - site.ground / 70);
    // 야간에도 짙을수록 높은 지형이 되도록 명도 순서를 유지한 채 어둡게 옮긴다.
    dot.style.setProperty("--cell", Number.isFinite(shade) ? `hsl(150 18% ${shade}%)` : "#e8ebec");
    dot.style.setProperty("--cell-night", Number.isFinite(shade) ? `hsl(150 18% ${12 + (shade - 55) / 2}%)` : "#2b3a3f");
  }
  for (const i of sites.keys()) {
    const dot = document.createElement("button");
    dot.tabIndex = -1;
    dot.onfocus = () => {
      if (dot.matches(":focus-visible")) gridDetails(true);
      pointTo(i);
    };
    shadeCell(dot, sites[i]);
    dot.onclick = () => {
      gridDetails(true);
      const site = sites[i];
      pause();
      if (cursor !== i) pointTo(i);
      if (selected !== i) {
        resetScan();
        clearDates();
        clearLow();
      }
      selected = i;
      let previewLayer;
      compare({
        key: i, name: coordinates(site), aspect: width / heightMm,
        accessAt: m => access(i,m).text + " · " + (roof ? "델프트 3DBAG 발췌 구역" :
          height.sourceAt ? "후지산 Z15 · 건물 포함" : "건물 미확인"),
        errorAt: m => frames.get(m)[i].error,
        paint(canvas, m, refresh) {
          if (!layers.has(canvas) && previewLayer) layers.set(canvas, previewLayer);
          return paint(canvas, i, frames.get(m)[i], refresh);
        },
        view(m) {
          const r = frames.get(m)[i];
          const site = r.anchor ?? sites[i];
          const direction = `${heights(site)} · 전경 방위 ${Number.isFinite(site.az) ? site.az.toFixed(3) + "°" : "미확인"}`;
          if (!site.observer) return {
            state: r.state, direction: `${direction} · 지형 미확인`, error: "정렬 오차 미확인",
          };
          const { x, y } = centerPosition(site, r);
          const inside = x !== undefined;
          const sky = r.trace?.state === "자료 부족" ? " · 천체 방향 " + (roof ? "건물" : "지형") + " 미확인" : "";
          const light = !moon ? " · " + lighting(site.observer, day[m].time) : "";
          return {
            state: r.state, x: inside ? x : undefined, y,
            direction: `${direction} / 고도 ${site.alt.toFixed(3)}° · ` +
              `${target} 방위 ${r.azimuth.toFixed(3)}° / 고도 ${r.altitude.toFixed(3)}°` + (inside ? "" : " · 화면 밖") + sky + light,
            error: errors(r, site) + " · " + buildingText(r.buildings, site, r),
          };
        },
      });
      show();
      // 로딩 중인 사진은 공유하지 않는다. paint는 기준점이 달라지면 새 윤곽을 그린다.
      if (!preview.hidden && !save.disabled) previewLayer = layers.get(preview);
    };
    grid.append(dot);
  }
  $("#clear").onclick = () => {
    clearDates();
    clearLow();
    resetScan();
    selected = undefined;
    compare(null);
    show();
    grid.children[cursor].focus();
  };
  let generation = 0;
  let dates = [plan.date], pendingDates;
  const checkDates = $("#checkDates");
  const dateWindows = $("#dateWindows");
  const progress = $("#dateProgress");
  const checkLabel = `고정 위치의 날짜별 시간대 찾기 · 하루 전체 · ${moon ? "1초" : "1분"} 간격`;
  checkDates.textContent = checkLabel;
  function clearDates() {
    pendingDates = null;
    progress.textContent = "";
    dateWindows.replaceChildren();
    checkDates.textContent = checkLabel;
  }
  function openDay(next, minute, second = 0) {
    const minutes = localMinutes(next, plan.timeZone);
    const same = minutes.findIndex(row => row.label === label(slider.valueAsNumber)?.replace(/^(..:..):../, "$1"));
    minute ??= Math.max(0, same);
    day = minutes;
    if (second) for (const row of day) {
      row.time.setUTCSeconds(second);
      row.label = row.label.replace(/^(..:..)/, time => `${time}:${String(second).padStart(2, "0")}`);
    }
    plan.date = next;
    periods();
    period.value = Math.floor(minute / 120) * 120;
    previous = undefined;
    resetScan();
    markDay();
    calculate(minute).catch(reportError);
  }
  function markDay() {
    for (const button of $("#dayMap").children) button.setAttribute("aria-pressed", button.textContent === plan.date);
  }
  function selectDates(selection, direction) {
    clearDates();
    dates = selection;
    searchPlan = { ...plan, dateDirection: direction };
    $("#dayMap").replaceChildren(...dates.map(d => {
      const button = document.createElement("button");
      button.textContent = d;
      button.onclick = () => openDay(d);
      return button;
    }));
    openDay(dates.includes(plan.date) ? plan.date : dates[0]);
  }
  dateSearch($("#dates"), plan.date, selectDates, date => planetDateError(plan.target, date));
  checkDates.onclick = async () => {
    if (pendingDates) {
      pendingDates = null;
      checkDates.textContent = checkLabel;
      progress.textContent = `취소 · ${progress.textContent}`;
      return;
    }
    pause();
    const job = {};
    pendingDates = job;
    checkDates.textContent = "날짜 탐색 취소";
    dateWindows.replaceChildren();
    const step = moon ? 1 : 60;
    let lastPaint = performance.now();
    try {
      for (const [index, d] of dates.entries()) {
        const minutes = localMinutes(d, plan.timeZone);
        const count = minutes.length * 60 / step;
        const samples = [];
        const states = new Set();
        const midnight = minutes[0].time.getTime();
        const stampAt = n => minutes[Math.floor(n * step / 60)].label.replace(/^(..:..)/,
          time => moon ? `${time}:${String(n % 60).padStart(2, "0")}` : time);
        function update(n) {
          progress.textContent = `${dateProgress(dates, index)} · ${d} ${roof ? "건물" : "지형"} 표본 ${n}/${count}개 완료 · ${stampAt(n)}부터 미검사`;
        }
        update(0);
        for (let i = 0; i < count; i++) {
          const time = new Date(midnight + i * step * 1000);
          let r = resultAt(selected, time);
          let loading;
          while ((loading = height.load?.())) {
            update(i);
            await loading;
            if (pendingDates !== job) return;
            r = resultAt(selected, time);
          }
          const unknown = r.state === "자료 부족" || r.state === "반경 밖";
          if (unknown || r.state.includes("가림")) states.add(r.state === "반경 밖" ? "미검사 · 반경 밖" : r.state);
          samples.push(unknown ? undefined : r.error ?? null);
          if (i + 1 < count && performance.now() - lastPaint > 32) {
            update(i + 1);
            await new Promise(resolve => setTimeout(resolve, 0));
            if (pendingDates !== job) return;
            lastPaint = performance.now();
          }
        }
        const { windows } = moonWindows(samples);
        const row = document.createElement("div");
        row.className = "dayRow";
        const heading = document.createElement("strong");
        heading.textContent = `${d} · ${stampAt(0)}–${stampAt(count - 1)} · ${step}초 간격 · ` +
          (roof ? "델프트 표본 건물" : height.sourceAt ? "지형·건물 검사" : "지형 검사") +
          (states.size ? ` · ${[...states].join(" · ")}` : "");
        row.append(heading);
        if (!windows.length && !states.size) row.append("검사한 범위에서 일치 없음");
        for (const w of windows) {
          for (const [text, n] of [[w.startKnown ? "시작" : "첫 일치(시작 미확인)", w.start],
            ["최적", w.best], [w.endKnown ? "종료" : "마지막 일치(종료 미확인)", w.end]]) {
            const button = document.createElement("button");
            button.textContent = `${text} ${stampAt(n)}`;
            button.onclick = () => {
              openDay(d, Math.floor(n * step / 60), n * step % 60);
              grid.scrollIntoView({block:"center"});
            };
            row.append(button);
          }
        }
        dateWindows.append(row);
        progress.textContent = `${dateProgress(dates, index + 1)} · ${d} 표본 ${count}/${count}개 완료`;
      }
    } catch (error) {
      if (pendingDates === job) dateWindows.append(`미계산 · ${error.message}`);
    } finally {
      if (pendingDates === job) {
        pendingDates = null;
        checkDates.textContent = checkLabel;
      }
    }
  };
  const readHeight = (lat, lon) => height(lat, lon);
  Object.defineProperty(readHeight, "zoom", { get: () => height.zoom });
  const drawMap = shapeMap(plan, sites, readHeight, revise);
  const showDirection = directionEditor(plan, revise, option?.roof, query.get("viewBearing"));
  if (query.has("viewBearing")) {
    const url = new URL(location.href);
    url.searchParams.delete("viewBearing");
    history.replaceState(history.state, "", url);
  }
  $("#geometry").disabled = $("#sample").disabled = false;
  function changes(minute) {
    const recommend = rows => {
      let best;
      for (const [i, r] of rows.get(minute).entries()) {
        if (r.error === undefined) continue;
        const {excluded,open} = access(i,minute);
        if (excluded) continue;
        const window = rangesBetween(+slider.min, +slider.max, m => rows.get(m)[i].error)
          .find(w => w.start <= minute && minute <= w.end);
        const duration = window.end - window.start;
        const priority = open ? 1 : 0;
        if (!best || priority > best.priority || priority === best.priority &&
            (duration > best.duration || duration === best.duration && r.error < best.error)) {
          best = { i, priority, duration, error: r.error };
        }
      }
      return best?.i;
    };
    const now = recommend(frames);
    const parts = [now === undefined ? "현재 추천 없음" : `${access(now,minute).text} · 추천 ${coordinates(sites[now])}`];
    if (previous?.has(+slider.min) && previous.has(+slider.max)) {
      const old = recommend(previous);
      const distance = spacing * Math.hypot(now % 11 - old % 11, Math.floor(now / 11) - Math.floor(old / 11));
      parts.push(`이전 기준 대비 이동 ${Number.isFinite(distance) ? Math.round(distance) + " m" : "비교 불가"}`);
      if (selected !== undefined) {
        const best = rows => rangesBetween(+slider.min, +slider.max, m => rows.get(m)[selected].error)
          .sort((a, b) => a.distance - b.distance)[0]?.best;
        const diff = best(frames) - best(previous);
        parts.push(`고정 위치 최적 시각 ${Number.isFinite(diff) ? `${diff > 0 ? "+" : ""}${diff}분` : "비교 불가"}`);
      }
    }
    $("#delta").textContent = parts.join(" · ");
  }
  function currentShape() {
    return plan.shape ?? (roof ? {
      type: "point", source: "manual", index: 0, rule: "fixed", percent: 0,
      vertices: [[plan.latitude, plan.longitude, plan.elevationM]],
    } : null);
  }
  const ratios = ratioPanel(plan, option,
    () => { if (frames && !slider.disabled) calculate(slider.valueAsNumber).catch(reportError); },
    () => { if (frames && !slider.disabled) show(); });
  async function calculate(minute = Number(period.value)) {
    save.disabled = true;
    $("#starPlaces").hidden = $("#starDetails").hidden = true;
    searchPlan = { ...plan, dateDirection:searchPlan.dateDirection };
    checkDates.disabled = !pendingDates;
    clearLow();
    clearSecondary();
    activePoint.hidden = true;
    secondaryPanel.hidden = true;
    inspection.hidden = true;
    inspection.querySelector("div").replaceChildren();
    clearCell();
    $("#cell").hidden = true;
    describePlan();
    cancelScan();
    const job = ++generation;
    $("#samplePicker").hidden = $("#gridDetails").hidden = true;
    pause();
    const start = Number(period.value);
    const end = Math.min(start + 119, day.length - 1);
    slider.min = start;
    slider.max = end;
    $(".ticks").replaceChildren(...[start, end].map(m => {
      const tick = document.createElement("span");
      tick.textContent = label(m);
      return tick;
    }));
    const next = new Map();
    // 새 꼭짓점 입력은 generation을 바꿔 이전 계산을 취소한다. 이전 추천만 잠근다.
    $("#ridgeSuggestions").inert = true;
    drawMap(null);
    ratios.prepare(sites);
    const shape = currentShape() || moon && plan.moonCriterion === "contour";
    let lastPaint = performance.now();
    profiles = shape ? [] : null;
    if (shape) {
      for (const site of sites) {
        profiles.push(cameraProfile(site));
        if (height.sourceAt && performance.now() - lastPaint > 45) {
          status.textContent = `전경 표고 검사 중 · ${profiles.length} / ${sites.length}곳`;
          slider.disabled = $("#play").disabled = true;
          await new Promise(resolve => setTimeout(resolve, 0));
          if (job !== generation) return;
          lastPaint = performance.now();
        }
      }
    }
    for (let m = start; m <= end; m++) {
      const row = [];
      for (const i of sites.keys()) {
        row.push(resultAt(i, day[m].time));
      if ((height.sourceAt || shape || plan.stars?.length || !moon && plan.mode === "outline") && performance.now() - lastPaint > 45) {
          slider.disabled = $("#play").disabled = true;
          $("#fixed").hidden = $("#light").hidden = true;
          grid.style.visibility = "hidden";
          $("output").value = "…";
          status.classList.remove("active");
          status.textContent = `윤곽 검사 중 · ${m - start + 1} / ${end - start + 1}분`;
          await new Promise(resolve => setTimeout(resolve, 0));
          if (job !== generation) return;
          lastPaint = performance.now();
        }
      }
      next.set(m, row);
    }
    const loading = height.load?.();
    if (loading) {
      slider.disabled = $("#play").disabled = true;
      status.textContent = "시선 방향 표고를 읽는 중";
      await loading;
      if (job !== generation) return;
      sites = survey();
      return calculate(minute);
    }
    frames = next;
    if (plan.stars?.length) starPlaces($("#starPlaces"), frames, plan, label, i => coordinates(sites[i]),
      ({ index, minute }) => {
        jump(minute);
        grid.children[index].click();
        $("#starDetails").scrollIntoView({ block: "center" });
      });
    calculated = new Date().toISOString();
    checkDates.disabled = false;
    $("#ridgeSuggestions").inert = false;
    grid.style.visibility = "";
    slider.disabled = $("#play").disabled = $("#fixed").hidden = false;
    jump(minute);
  }
  function show() {
    $("#loadingState").hidden = true;
    const m = slider.valueAsNumber;
    $("output").value = label(m);
    const current = `${option ? pointLabel(option) : "① 전경"} · ${label(m)}`;
    activePoint.textContent = current;
    activePoint.hidden = false;
    slider.setAttribute("aria-valuetext", current);
    const frame = frames.get(m);
    let count = 0;
    let unknown = 0;
    let far = 0;
    const sizes = ratios.render(sites, frame, selected);
    const counts = { blocked:0, building:0, outside:0, unchecked:0 };
    for (const [i, result] of frame.entries()) {
      const dot = grid.children[i];
      const { state, error } = result;
      const explanation = result.group?.reason || state;
      const verdict = height.sourceAt && fujiVerdict(sites[i], result);
      if (verdict) {
        const code = verdict[1];
        dot.dataset.state = code;
        dot.className = { passed:"match", partial:"match", missing:"unknown", unchecked:"outside", outside:"" }[code] ?? code;
        if (code in counts) counts[code]++;
      } else {
        delete dot.dataset.state;
        dot.className = error !== undefined ? "match" : state.endsWith("가림") ? "blocked"
          : state === "반경 밖" ? "outside" : ["불일치", "방향 불일치", "윤곽 잘림", "별 잘림"].includes(state) ? "" : "unknown";
      }
      if (dot.className === "match") count++;
      if (dot.className === "unknown") unknown++;
      if (dot.className === "match" && result.far) {
        far++;
        dot.classList.add("far");
      }
      if (result.anchor?.uncertain && plan.shape) dot.classList.add("uncertain");
      const boundary = (result.anchor ?? sites[i]).trace?.range === "경계" || (result.trace ?? result.skyTrace)?.range === "경계";
      dot.classList.toggle("boundary", boundary);
      dot.title = `${coordinates(sites[i])} · ${verdict ? verdict[2] : explanation}` + (boundary ? " · 경계" : "") +
        (result.anchor?.uncertain ? " · 높이 불확실" : "") + " · " + access(i,m).text;
      if (sizes[i]) dot.title += sizes[i].text;
      dot.toggleAttribute("data-ratio", !!sizes[i]?.within);
      dot.setAttribute("aria-label", `${i + 1}번 · ${position(i)} · ${dot.title}`);
      dot.setAttribute("aria-pressed", String(selected === i));
      const item = sampleList.options[i + 1];
      const text = `${i + 1}번 · ${verdict ? verdict[2] : state}` + (sizes[i] ? " · " + sizes[i].size : "");
      if (item.text !== text) item.text = text;
    }
    sampleList.value = selected === undefined ? "" : String(selected);
    steps.sync();
    $("#samplePicker").hidden = $("#gridDetails").hidden = false;
    pointTo(cursor);
    showCell(frame, m);
    status.classList.toggle("active", count > 0);
    const candidates = `후보 ${count}곳` + (far ? ` (원거리 미확인 ${far}곳)` : "");
    status.textContent = height.sourceAt
      ? `${candidates} · 지형 가림 ${counts.blocked}곳 · 건물 가림 ${counts.building}곳 · 자료 부족 ${unknown}곳 · 미검사 ${counts.unchecked}곳 · 구도 밖 ${counts.outside}곳`
      : (count ? candidates : unknown ? "확인된 후보 없음" : "후보 없음") + (unknown ? ` · 미확인 ${unknown}곳` : "");
    drawMap(frame, selected, profiles?.[selected], sites, sizes);
    if (plan.shape) changes(m);
    const site = frame[selected]?.anchor ?? sites[selected];
    const inspected = site && inspectFujiSky(site, frame[selected]);
    save.hidden = !site;
    $("#cardStatus").textContent = "";
    showDirection(site);
    inspection.hidden = roof || !site?.observer;
    if (!inspection.hidden) inspection.querySelector("summary").textContent = `${current} · 전경과 천체 중심 가림 상세 검사`;
    sections = inspection.hidden ? null : sightSections(site, frame[selected], moon && plan.moonCriterion === "lower");
    surface(site, inspected, sections, target);
    if (inspection.hidden) inspection.querySelector("div").replaceChildren();
    else inspect();
    if (!moon) {
      const observer = site?.observer ?? zone;
      $("#light").hidden = false;
      $("#light").textContent = `${site?.observer ? "고정 위치" : "구역 중심"} 기준 ${lighting(observer, day[m].time)} · ` +
        (height.sourceAt ? "후보는 구도·지형·건물 검사를 통과한 표본입니다. " : "후보는 기하학적 정렬만 뜻합니다. ") +
        `낮이나 박명에는 ${target}이 보이지 않을 수 있습니다.`;
    }
    $("#clear").disabled = !site;
    checkDates.hidden = !site;
    low.hidden = !site;
    showLow(m);
    const photo = $("#fixedPhoto"), caption = $("#fixedCaption");
    photo.hidden = !site?.observer;
    clearSecondary();
    secondaryPanel.hidden = photo.hidden || secondarySelect.options.length < 2;
    $("#editPhoto").hidden = !moon || photo.hidden;
    if (!roof) updateDepth(photo.hidden ? null : site);
    caption.hidden = !site;
    if (plan.stars?.length) {
      const result = frame[selected];
      const group = starDetails($("#starDetails"), plan, site, day[m].time, result, label(m));
      if (group && !result.group) result.previewGroup = group;
    }
    if (site) {
      save.disabled = false;
      let secondary;
      const bPoint = !photo.hidden && !slider.disabled && secondarySelect.value !== ""
        ? plan.options?.points.find(point => String(point.id) === secondarySelect.value &&
            point.id !== option?.id && secondarySupported(point))
        : undefined;
      if (bPoint) {
        const result = frame[selected];
        const verdict = height.sourceAt ? fujiVerdict(site, result) : null;
        const passed = verdict ? ["passed", "partial"].includes(verdict[1]) : result.error !== undefined;
        // 두 번째 전경의 타일 요청도 paint의 height.load가 함께 읽도록 먼저 계산한다.
        const outcome = secondaryForeground(plan, { site, passed }, bPoint);
        secondary = { bPoint, verdict, outcome };
      }
      const text = paint(preview, selected, frame[selected], show);
      save.onclick = () => {
        pause();
        $("#cardStatus").textContent = saveCard({
          plan, id: option?.id ?? null, name: option ? pointLabel(option) : "① 전경",
          target, site, time: label(m), calculated, roof,
          interval: `${label(+slider.min)}–${label(+slider.max)}`,
          marker: site.observer ? centerPosition(site, frame[selected]) : {}
        });
        lastCard(readPlan);
      };
      caption.textContent = `${current} · ${text}` + (photo.hidden ? "" : ` · ${photoAxes}` +
        " · 십자는 전경 기준점, 점선 원은 가림, 노란 점은 가려져도 표시하는 천체 중심입니다." +
        (plan.shape ? " 흰 점은 보이는 윤곽입니다." : ""));
      const marker = photo.querySelector("i");
      const { x, y } = photo.hidden ? {} : centerPosition(site, frame[selected]);
      marker.hidden = x === undefined;
      if (!marker.hidden) {
        marker.style.left = `${x}%`;
        marker.style.top = `${y}%`;
      }
      if (secondary) {
        const { bPoint, verdict, outcome } = secondary;
        const aId = option?.id;
        const aText = verdict ? verdict[2] : frame[selected].state;
        const parts = [
          ["a", `A${aId === undefined ? "" : ` #${aId}`} · ${aText}`],
          ["b", `B #${bPoint.id} · ${outcome.state}`],
          ["together", `함께 ${!outcome.together ? "통과 불가" : frame[selected].far ? "기본 범위 통과 · 원거리 미확인" : "통과"}`],
        ];
        secondaryResult.replaceChildren();
        for (const [index, [part, text]] of parts.entries()) {
          if (index) secondaryResult.append(" · ");
          const span = document.createElement("span");
          span.dataset.part = part;
          span.textContent = text;
          secondaryResult.append(span);
        }
        secondaryAMark.hidden = false;
        secondaryAMark.textContent = "A";
        secondaryAMark.title = `A${aId === undefined ? "" : ` #${aId}`} · ${aText}`;
        secondaryAMark.style.left = `${plan.frameX ?? 50}%`;
        secondaryAMark.style.top = `${plan.frameY ?? 50}%`;
        const inside = Number.isFinite(outcome.x) && Number.isFinite(outcome.y);
        secondaryBMark.hidden = !inside;
        if (inside) {
          secondaryBMark.textContent = "B";
          secondaryBMark.title = `B #${bPoint.id} · ${outcome.state}`;
          secondaryBMark.dataset.state = outcome.state;
          secondaryBMark.style.left = `${outcome.x}%`;
          secondaryBMark.style.top = `${outcome.y}%`;
        }
      }
    }
    scan.hidden = !moon || !site;
    $("#localTime").textContent = site ? `고정 ${selected + 1}번 · ${label(m)} ${zoneLabel(plan.timeZone, day[m].time)}` : "";
    $("#sight").textContent = sections
      ? (height.sourceAt ? "지형 · " : "") + `전경 ${obstruction(sections[0])} · ${target} 중심 ${obstruction(sections[1])}`
      : site && !roof ? "전경·천체 시선 미확인" : "";
    $("#location").textContent = site ? `${coordinates(site)} · ${height.sourceAt ? fujiVerdict(site,frame[selected])[2] : frame[selected].state}` : "표본을 눌러 위치를 고정하세요.";
    if (frame[selected]?.state === "방향 불일치") {
      $("#location").textContent += ` · 실제 방위 ${site.az.toFixed(3)}° · 위치를 바꾸거나 촬영 방향 제한을 해제하세요.`;
    }
    if (site) {
      const entry = document.createElement("span");
      entry.textContent = " · " + access(selected,m).text;
      $("#location").append(entry);
    }
    $("#detail").textContent = "";
    $("#clearance").textContent = site ? heights(site) : "";
    if (site?.observer) {
      const r = frame[selected];
      const sky = r.trace ?? r.skyTrace;
      $("#clearance").textContent += "\n" + clearance("전경", site.trace) +
        (sky ? "\n" + clearance(target, sky) : "") + "\n" + buildingText(r.buildings, site, inspected);
      $("#detail").textContent = `전경 ${site.foreground} ` +
        `(방위 ${site.az.toFixed(3)}° / 고도 ${site.alt.toFixed(3)}°) · ${target} 방위 ${r.azimuth.toFixed(3)}° / 고도 ${r.altitude.toFixed(3)}° · ` +
        `좌우 ${r.x.toFixed(3)}° / 상하 ${r.y.toFixed(3)}° · ${localText(plan.timeZone, day[m].time)}`;
      if (moon || plan.shape) $("#detail").textContent += ` · ${errors(r, r.anchor ?? site)}`;
      if (site.point) $("#detail").textContent += ` · 기준점 ${site.point.latitude.toFixed(6)}, ${site.point.longitude.toFixed(6)} / ${site.point.z.toFixed(roof ? 3 : 2)}\u00a0m`;
      const trace = r.trace ?? site.trace;
      const direction = r.trace ? "천체" : "전경";
      if (!roof) $("#detail").textContent += ` · ${direction} 방향 ${trace.reason ?? "마지막 검사"} ${Math.round(trace.lastM)} m`;
      if (trace.state === "자료 부족") $("#detail").textContent += " (미확인)";
      $("#detail").textContent += coverage(trace);
      if (r.skyTrace) $("#detail").textContent += ` · 천체 방향 ${(r.skyTrace.lastM / 1000).toFixed(1)}\u00a0km까지 통과`;
      if (r.far) $("#detail").textContent += " · 원거리 미확인" + coverage(r.far);
    }
    const ranges = rangesBetween(+slider.min, +slider.max, minute => {
      const results = frames.get(minute);
      return site ? results[selected].error : results.find(r => r.error !== undefined)?.error;
    });
    $("#availability").replaceChildren();
    $("#windows").replaceChildren();
    if (showSky) showSky(site, day, ranges, m);
    const next = ranges.find(range => range.start > m);
    if (next && (site ? frame[selected].error === undefined : !count)) {
      const button = document.createElement("button");
      button.textContent = `다음 가능 시각 ${label(next.start)}`;
      button.onclick = () => jump(next.start);
      $("#availability").append(button);
    }
    if (site) for (const { start, best, end } of ranges) {
      const row = document.createElement("button");
      row.textContent = `시작 ${label(start)} · 최적 ${label(best)} · 종료 ${label(end)}`;
      row.onclick = () => jump(best);
      $("#windows").append(row);
    }
  }
  secondarySelect.onchange = () => {
    clearSecondary();
    if (frames && !slider.disabled && selected !== undefined) show();
  };
  period.onchange = () => {
    previous = undefined;
    calculate().catch(reportError);
  };
  tripodM.onchange = errorM.onchange = () => {
    if (!tripodM.reportValidity() || !errorM.reportValidity()) {
      tripodM.value = sites[0].tripodM;
      errorM.value = Number.isFinite(sites[0].errorM) ? sites[0].errorM : "";
      return;
    }
    if (roof && basis.value === "ground") saveRoofSettings(basis.value, tripodM.valueAsNumber);
    sites = survey();
    clearDates();
    resetScan();
    previous = undefined;
    calculate(slider.valueAsNumber).catch(reportError);
  };
  function revise() {
    clearDates();
    resetScan();
    if (moon) readCriterion();
    previous = slider.disabled ? undefined : frames;
    $("#storage").textContent = saveReference(plan, option?.id) ? "" : "전경 선택 또는 저장소를 확인하세요. 변경 사항을 저장하지 못했습니다.";
    calculate(slider.valueAsNumber).catch(reportError);
  }
  criterion.onchange = tolerance.onchange = revise;
  phase.hidden = !moon;
  phase.onchange = () => {
    const enabled = $("#filterPhase").checked;
    min.disabled = max.disabled = trend.disabled = !enabled;
    max.setCustomValidity(min.valueAsNumber > max.valueAsNumber ? "최대값을 최소값 이상으로 입력하세요." : "");
    if (enabled && (!min.reportValidity() || !max.reportValidity())) return;
    plan.phaseFilter = enabled ? { min: min.valueAsNumber, max: max.valueAsNumber, trend: trend.value } : null;
    revise();
  };
  if (!roof) {
    const sampling = $("#sampling");
    const description = " · 통과한 표고 셀마다 검사 · 수직 오차는 입력한 가정값만 사용합니다. 설정 화면의 카메라 해발은 더하지 않습니다.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "다시 요청";
    function showTerrain() {
      $(".legend .blocked").textContent = height.sourceAt ? "지형 가림" : "가림";
      $(".legend .building").hidden = !height.sourceAt;
      sampling.textContent = dataset() + description + (height.notice ? ` 표고: ${height.notice}. ` : "");
      if (height.retry) sampling.append(retry);
    }
    refreshTerrain = async () => {
      const job = ++generation;
      const minute = Math.max(Number(period.value), slider.valueAsNumber);
      pause();
      clearDates();
      resetScan();
      clearCell();
      clearSecondary();
      secondaryPanel.hidden = true;
      selected = previous = undefined;
      compare(null, true);
      drawMap(null);
      status.classList.remove("active");
      activePoint.hidden = true;
      status.textContent = "자료 변경 중 · 미검사";
      $("#loadingState").hidden = false;
      $("#fixed").hidden = $("#samplePicker").hidden = $("#gridDetails").hidden = true;
      grid.style.visibility = "hidden";
      slider.disabled = $("#play").disabled = true;
      $("#survey").inert = true;
      $("#fujiData").inert = true;
      height.onLoad = null;
      try {
        const next = await terrain(lat, lon, {pack:data.pack});
        if (job !== generation) return;
        height = next;
        zone = new Astronomy.Observer(lat, lon, 0);
        height.onLoad = showTerrain;
        const rows = await prepareSites();
        if (job !== generation) return;
        sites = rows;
        drawMap.refreshElevation();
        sites.forEach((site, i) => shadeCell(grid.children[i], site));
        showTerrain();
        await calculate(minute);
      } finally {
        $("#survey").inert = false;
        $("#fujiData").inert = false;
      }
    };
    retry.onclick = () => refreshTerrain().catch(reportError);
    height.onLoad = showTerrain;
    showTerrain();
    initial = null;
  }
  const start = plan.stars?.length ? minuteIndex(day, plan) : undefined;
  if (start !== undefined) period.value = Math.floor(start / 120) * 120;
  await calculate(start);
}

function reportError(error) {
  $("#loadingState").hidden = true;
  activePoint.hidden = true;
  status.textContent = summary.textContent = "계산할 수 없습니다. 촬영 구도와 연결을 확인하세요.";
  console.error(error);
}

load().catch(reportError);
