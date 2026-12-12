import { readPlan } from "./plan.js";
import { localMinutes } from "./alignment.mjs";
import { terrain, viewpoint, alignment, sightSections } from "./alignment.js";
import { playback, rangesBetween, moonWindows } from "./timeline.js";
import { comparison } from "./compare.js";

const $ = selector => document.querySelector(selector);
const plan = readPlan();
const summary = $("#summary");
const slider = $("#minute");
const period = $("#period");
const form = $("form");
const grid = $("#grid");
const status = $("#status");

function drawSections(panel, sections, elevationM, name) {
  const view = panel.querySelector("div");
  view.replaceChildren();
  const values = sections.flatMap(s => s.samples.flatMap(p => [p.height, p.line])).filter(Number.isFinite);
  const low = Math.floor(Math.min(elevationM, ...values));
  const high = Math.max(low + 1, Math.ceil(Math.max(elevationM, ...values)));
  const x = m => 8 + 464 * m / sections[1].limit;
  const y = h => 142 - 132 * (h - low) / (high - low);
  const distance = m => `${Number(m.toFixed(2))} m`;
  const row = (text, tag = "div") => {
    const element = document.createElement(tag);
    element.textContent = text;
    view.append(element);
  };
  row(`가로 0~${distance(sections[1].limit)} · 해발 ${low}~${high} m · 30 m 간격과 끝점 직전 검사`);
  for (const [i, { az, limit, samples, blocks, gaps, first }] of sections.entries()) {
    const title = i ? `${name} 중심` : "전경";
    const entry = blocks[0]?.entry;
    const result = entry ? `${first ? "첫 가림" : "최초 미확인 · 확인된 가림"} ${distance(entry.m)} / 해발 ${distance(entry.height)}`
      : gaps.length ? "미확인" : "가림 없음";
    row(`${title} · ${result}`, "strong");
    row(`방위 ${az.toFixed(2)}° · 검사 한계 ${distance(limit)}` +
      (i ? "" : ` · 선택점 해발 ${distance(elevationM)}`));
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
    summary.textContent = "촬영 구도 설정에서 유효한 계획을 먼저 저장하세요.";
    return;
  }
  if (!window.Astronomy) {
    summary.textContent = "천문 계산 자료를 불러오지 못했습니다. 연결을 확인하세요.";
    return;
  }
  // SIMBAD M 31 (ICRS J2000): 적경은 시간, 적위는 도.
  Astronomy.DefineStar(Astronomy.Body.Star1, 42 / 60 + 44.330 / 3600, 41 + 16 / 60 + 7.50 / 3600, 2500000);
  const day = localMinutes(plan.date, plan.timeZone);
  const target = plan.target === "moon" ? "달" : "M31";
  const mode = plan.mode === "center" ? "중심" : "전체 윤곽";
  const framing = plan.target === "moon" ? `화각 검사: ${mode}` : `${mode} 판정`;
  summary.textContent = `${plan.date} · ${plan.timeZone} · ${target} ${framing} · ${plan.focalLengthMm} mm · ` +
    `오른쪽 ${plan.offsetXDeg}° / 위 ${plan.offsetYDeg}° (각 축 ±${plan.toleranceDeg}°) · ` +
    `전경 ${plan.latitude}°, ${plan.longitude}° / ${plan.elevationM} m · 반경 ${plan.radiusKm} km`;
  if (plan.target === "M31" && plan.mode === "outline") summary.textContent += " · 광학 타원 190′ × 60′";
  for (let i = 0; i < day.length; i += 120) {
    period.add(new Option(`${day[i].label} – ${day[Math.min(i + 119, day.length - 1)].label}`, i));
  }
  const query = new URLSearchParams(location.search);
  const criterion = form.elements.moonCriterion;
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
  $("#moon-rule").hidden = criterion.disabled = !moon;
  for (const field of form.querySelectorAll("[name]")) {
    if (query.has(field.name)) field.value = query.get(field.name);
  }
  if (!criterion.value) criterion.value = "center";
  function readCriterion() {
    $("#contact").hidden = tolerance.disabled = !moon || criterion.value !== "lower";
    const value = tolerance.valueAsNumber;
    if (!Number.isFinite(value) || value < Number(tolerance.min) || value > Number(tolerance.max)) {
      tolerance.value = plan.contactToleranceDeg ?? tolerance.defaultValue;
    }
    plan.moonCriterion = criterion.value;
    plan.contactToleranceDeg = tolerance.valueAsNumber;
  }
  $("#survey").hidden = false;
  if (moon) readCriterion();
  if (!form.reportValidity()) {
    status.textContent = "구역 좌표와 높이 입력을 확인하세요.";
    return;
  }
  const lat = form.elements.lat.valueAsNumber;
  const lon = form.elements.lon.valueAsNumber;
  const resolution = Math.round(2 * Math.PI * 6371000 * Math.cos(lat * Math.PI / 180) / 524288);
  $("#sampling").textContent = `국토지리원 DEM Z11 수평 간격 약 ${resolution} m · 시선 검사 간격 30 m · ` +
    "수직 오차는 입력한 가정값만 사용합니다. 설정 화면의 카메라 해발은 더하지 않습니다.";
  criterion.disabled = tolerance.disabled = tripodM.disabled = errorM.disabled = true;
  const height = await terrain(lat, lon);
  tripodM.disabled = errorM.disabled = false;
  criterion.disabled = !moon;
  tolerance.disabled = $("#contact").hidden;
  const zone = new Astronomy.Observer(lat, lon, 0);
  const survey = () => Array.from({ length: 77 }, (_, i) => viewpoint(plan,
    lat + (3 - Math.floor(i / 11)) * 250 / 111195,
    lon + (i % 11 - 5) * 250 / (111195 * Math.cos(lat * Math.PI / 180)), height,
    tripodM.valueAsNumber, errorM.valueAsNumber));
  let sites = survey();
  function heights(site) {
    return Number.isFinite(site.eye)
      ? `지면 해발 ${site.ground.toFixed(2)}\u00a0m + 지상 높이 ${site.tripodM}\u00a0m = 카메라 해발 ${site.eye.toFixed(2)}\u00a0m`
      : `지면 해발 미확인 · 지상 높이 ${site.tripodM}\u00a0m · 카메라 해발 미확인`;
  }
  function clearance(name, trace) {
    const gap = Math.min(trace.clearanceM, trace.sameCellM);
    const value = trace.missing || !Number.isFinite(gap) ? "미확인" : `${gap.toFixed(3)}\u00a0m`;
    const range = trace.range === "경계" ? "경계 (통과·가림 모두 가능)" : trace.range;
    return `${name} 시선 여유 ${value} · 기준 ${trace.state} · ` +
      (range ? `±${errorM.valueAsNumber}\u00a0m 가정 시 ${range}` : "수직 오차 미확인");
  }
  const coordinates = s => `${s.lat.toFixed(6)}°, ${s.lon.toFixed(6)}°`;
  let selected;
  let frames;
  const inspection = $("#inspection");
  function inspect() {
    if (!inspection.open || inspection.hidden) return;
    const result = frames.get(slider.valueAsNumber)[selected];
    const sections = sightSections(sites[selected], result, moon && plan.moonCriterion === "lower");
    drawSections(inspection, sections, plan.elevationM, target);
  }
  inspection.ontoggle = inspect;
  let seconds = [];
  const scan = $("#scan");
  const precision = $("#precision");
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
  }
  function stamp(s) {
    return label(Math.floor(s / 60)).replace(/^\d\d:\d\d/, time =>
      `${time}:${String(s % 60).padStart(2, "0")}`);
  }
  function showScan() {
    const { checked, windows, missing } = moonWindows(seconds);
    precision.replaceChildren();
    function line(text) {
      const row = document.createElement("div");
      row.textContent = text;
      precision.append(row);
    }
    const spans = ranges => ranges.map(r => `${stamp(r.start)}–${stamp(r.end)}`).join(", ");
    line("1초 간격 · 검사 완료 " + (spans(checked) || "없음"));
    if (missing.length) line("자료 부족 · 미확인 " + spans(missing));
    if (checked.length && !windows.length) line("검사한 범위에서 일치 없음");
    for (const { start, best, end, startKnown, endKnown } of windows) {
      const from = startKnown ? "시작" : "시작 미확인 · 첫 일치";
      const to = endKnown ? "종료" : "마지막 일치";
      line(`${from} ${stamp(start)} · 최소 오차 ${stamp(best)} · ${to} ${stamp(end)}` +
        (endKnown ? "" : " · 종료 미확인"));
    }
  }
  scan.onclick = async () => {
    if (pendingScan) return cancelScan();
    if (!moon || selected === undefined) return;
    pause();
    const first = Number(slider.min) * 60;
    const until = (Number(slider.max) + 1) * 60;
    const midnight = day[0].time.getTime();
    const site = sites[selected];
    const batch = [];
    pendingScan = batch;
    let lastPaint = performance.now();
    try {
      for (let s = first; s < until; s++) {
        const result = alignment(plan, site, new Date(midnight + s * 1000));
        batch.push(result.state === "자료 부족" ? undefined : result.error ?? null);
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
  const { sensorWidthMm: width, sensorHeightMm: heightMm, focalLengthMm: focal } = plan;
  const compare = comparison(slider, pause, label,
    `${plan.date} · ${plan.timeZone} · 센서 ${width} × ${heightMm} mm · ${focal} mm · ` +
    `전경 ${plan.foreground === "building" ? "지붕 끝" : "정상"}(+)과 ${target} 중심(노란 점) · ${framing} · 표식은 실제 크기가 아닙니다. ` +
      `중심 허용 범위는 각 축 ±${plan.toleranceDeg}° · 선택한 탐색 시간대 안에서만 비교합니다.`);
  const project = (angle, size) => 50 + 100 * focal * Math.tan(angle * Math.PI / 180) / size;
  function errors(r) {
    const axes = `정렬 오차 좌우 ${(r.x - plan.offsetXDeg).toFixed(3)}° / 상하 ${(r.y - plan.offsetYDeg).toFixed(3)}°`;
    if (!moon) return axes;
    return `${criterion.selectedOptions[0].text} 기준 · ${axes} (중심 ${r.centerMatch ? "통과" : "벗어남"}) · ` +
      `중심 각거리 ${r.separationDeg.toFixed(4)}° / 각반지름 ${r.radiusDeg.toFixed(4)}° · ` +
      `원반 ${r.overlap ? "포함" : "분리"} · 아래 끝까지 ${r.lowerErrorDeg.toFixed(4)}°` +
      (plan.moonCriterion === "lower" ? ` (허용 ${plan.contactToleranceDeg}°)` : "");
  }
  for (const [i, site] of sites.entries()) {
    const dot = document.createElement("button");
    const shade = Math.max(55, 98 - site.ground / 70);
    dot.style.background = Number.isFinite(shade) ? `hsl(150 18% ${shade}%)` : "#e8ebec";
    dot.onclick = () => {
      pause();
      if (selected !== i) resetScan();
      selected = i;
      compare({
        key: i, name: coordinates(site), aspect: width / heightMm,
        access: "접근·야간 개방 미확인 · 건물 미확인",
        errorAt: m => frames.get(m)[i].error,
        view(m) {
          const site = sites[i];
          const r = frames.get(m)[i];
          const direction = `${heights(site)} · 전경 방위 ${site.az.toFixed(3)}°`;
          if (!site.observer) return {
            state: r.state, direction: `${direction} · 지형 미확인`, error: "정렬 오차 미확인",
          };
          const x = project(r.x, width);
          const y = project(-r.y, heightMm);
          const inside = Math.abs(r.x) < 90 && Math.abs(r.y) < 90 && x >= 0 && x <= 100 && y >= 0 && y <= 100;
          const terrain = site.foreground === "자료 부족" ? "미확인" : site.foreground;
          const sky = r.trace?.state === "자료 부족" ? " · 천체 방향 지형 미확인" : "";
          const light = plan.target === "M31" ? " · " + lighting(site.observer, day[m].time) : "";
          return {
            state: r.state, x: inside ? x : undefined, y,
            direction: `${direction} / 고도 ${site.alt.toFixed(3)}° · 전경 지형 ${terrain} · ` +
              `${target} 방위 ${r.azimuth.toFixed(3)}° / 고도 ${r.altitude.toFixed(3)}°` + (inside ? "" : " · 화면 밖") + sky + light,
            error: errors(r),
          };
        },
      });
      show();
    };
    grid.append(dot);
  }
  $("#clear").onclick = () => {
    resetScan();
    selected = undefined;
    compare(null);
    show();
  };
  let generation = 0;
  async function calculate(minute = Number(period.value)) {
    cancelScan();
    const job = ++generation;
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
    let lastPaint = performance.now();
    for (let m = start; m <= end; m++) {
      const row = [];
      for (const site of sites) {
        row.push(alignment(plan, site, day[m].time));
        if (plan.target === "M31" && plan.mode === "outline" && performance.now() - lastPaint > 45) {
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
    frames = next;
    grid.style.visibility = "";
    slider.disabled = $("#play").disabled = $("#fixed").hidden = false;
    jump(minute);
  }
  function show() {
    const m = slider.valueAsNumber;
    $("output").value = label(m);
    slider.setAttribute("aria-valuetext", label(m));
    const frame = frames.get(m);
    let count = 0;
    let unknown = 0;
    for (const [i, result] of frame.entries()) {
      const dot = grid.children[i];
      const { state, error } = result;
      dot.className = error !== undefined ? "match" : state.endsWith("가림") ? "blocked"
        : state === "반경 밖" ? "outside" : state === "불일치" || state === "윤곽 잘림" ? "" : "unknown";
      if (dot.className === "match") count++;
      if (dot.className === "unknown") unknown++;
      const boundary = sites[i].trace?.range === "경계" || (result.trace ?? result.skyTrace)?.range === "경계";
      dot.classList.toggle("boundary", boundary);
      dot.title = `${coordinates(sites[i])} · ${state}` + (boundary ? " · 경계" : "");
      dot.setAttribute("aria-label", dot.title);
      dot.setAttribute("aria-pressed", String(selected === i));
    }
    status.classList.toggle("active", count > 0);
    status.textContent = (count ? `후보 ${count}곳` : unknown ? "확인된 후보 없음" : "후보 없음") +
      (unknown ? ` · 미확인 ${unknown}곳` : "");
    const site = sites[selected];
    inspection.hidden = !site?.observer;
    if (inspection.hidden) inspection.querySelector("div").replaceChildren();
    else inspect();
    if (plan.target === "M31") {
      const observer = site?.observer ?? zone;
      $("#light").hidden = false;
      $("#light").textContent = `${site?.observer ? "고정 위치" : "구역 중심"} 기준 ${lighting(observer, day[m].time)} · ` +
        "후보는 기하학적 정렬만 뜻합니다. 낮이나 박명에는 M31이 보이지 않을 수 있습니다.";
    }
    $("#clear").disabled = !site;
    scan.hidden = !moon || !site;
    $("#location").textContent = site ? `${coordinates(site)} · ${frame[selected].state}` : "표본을 눌러 위치를 고정하세요.";
    $("#detail").textContent = "";
    $("#clearance").textContent = site ? heights(site) : "";
    if (site?.observer) {
      const r = frame[selected];
      const sky = r.trace ?? r.skyTrace;
      $("#clearance").textContent += "\n" + clearance("전경", site.trace) +
        (sky ? "\n" + clearance(target, sky) : "");
      $("#detail").textContent = `전경 ${site.foreground} ` +
        `(방위 ${site.az.toFixed(3)}° / 고도 ${site.alt.toFixed(3)}°) · ${target} 방위 ${r.azimuth.toFixed(3)}° / 고도 ${r.altitude.toFixed(3)}° · ` +
        `좌우 ${r.x.toFixed(3)}° / 상하 ${r.y.toFixed(3)}° · ${day[m].time.toISOString()}`;
      if (moon) $("#detail").textContent += ` · ${errors(r)}`;
      const trace = r.trace ?? site.trace;
      const direction = r.trace ? "천체" : "전경";
      $("#detail").textContent += ` · ${direction} 방향 ${trace.reason ?? "마지막 검사"} ${Math.round(trace.lastM)} m`;
      if (trace.state === "자료 부족") $("#detail").textContent += " (미확인)";
    }
    const ranges = rangesBetween(+slider.min, +slider.max, minute => {
      const results = frames.get(minute);
      return site ? results[selected].error : results.find(r => r.error !== undefined)?.error;
    });
    $("#availability").replaceChildren();
    $("#windows").replaceChildren();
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
  period.onchange = () => calculate().catch(reportError);
  tripodM.onchange = errorM.onchange = () => {
    if (!tripodM.reportValidity() || !errorM.reportValidity()) {
      tripodM.value = sites[0].tripodM;
      errorM.value = Number.isFinite(sites[0].errorM) ? sites[0].errorM : "";
      return;
    }
    resetScan();
    sites = survey();
    calculate(slider.valueAsNumber).catch(reportError);
  };
  criterion.onchange = tolerance.onchange = () => {
    resetScan();
    readCriterion();
    calculate(slider.valueAsNumber).catch(reportError);
  };
  await calculate();
}

function reportError(error) {
  status.textContent = summary.textContent = "계산할 수 없습니다. 촬영 구도와 연결을 확인하세요.";
  console.error(error);
}

load().catch(reportError);
