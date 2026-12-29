import { playback, rangesBetween } from "./timeline.js";
import { comparison } from "./compare.js";
import { readStored } from "./plan.js";

function showPlanEntry() {
  const plan = readStored();
  const start = document.querySelector("#start");
  const resume = document.querySelector("#resume");
  const fresh = document.querySelector("#newPlan");
  const back = document.querySelector("#returnPlan");
  const query = new URLSearchParams(location.search);
  start.hidden = query.has("example") || query.has("scene") || location.pathname.endsWith("/lake.html");
  back.hidden = !start.hidden;
  const landing = !start.hidden && (location.pathname.endsWith("/index.html") || document.body.hasAttribute("data-home"));
  document.querySelector("#lakeIntro").hidden = landing;
  if (landing) {
    document.querySelector("#load-state").hidden = true;
    const host = document.querySelector("#studio");
    if (!host.shadowRoot) {
      host.attachShadow({mode:"open"});
      import("./studio.js").then(module => module.mount()).catch(() => {
        const hint = document.querySelector("#startHint");
        hint.textContent = "촬영 지도를 열지 못했습니다. 아래 계획과 예제를 사용할 수 있습니다.";
      });
    }
  }
  if (!start.hidden) document.title = "촬영 계획 시작 · 사진구도";
  resume.textContent = plan ? `이전 계획 이어서 보기 · ${plan.date} 이어가기` : "이전 계획 이어서 보기";
  if (plan) {
    resume.href = "plan.html";
    resume.removeAttribute("aria-disabled");
  } else {
    resume.removeAttribute("href");
    resume.setAttribute("aria-disabled", "true");
  }
  document.querySelector("#startHint").textContent = plan
    ? "새 계획은 첫 변경부터 자동 저장됩니다. 이전 계획을 보관하려면 먼저 이름을 붙여 저장하세요."
    : "이 브라우저에 저장한 계획이 없습니다.";
  fresh.classList.toggle("find", !plan && !start.hidden);
  resume.classList.toggle("find", !!plan && !start.hidden);
  back.classList.toggle("find", start.hidden);
  back.textContent = plan ? `${plan.date} 촬영 계획 이어가기` : "새 촬영 계획 시작";
}

showPlanEntry();
window.addEventListener("pageshow", showPlanEntry);
window.addEventListener("storage", showPlanEntry);

const slider = document.querySelector("#minute");
const button = document.querySelector("#play");
const time = document.querySelector("output");
const status = document.querySelector("#status");
const area = document.querySelector("#area");
const map = document.querySelector("#map");
const pin = document.querySelector("#pin");
const clear = document.querySelector("#clear");
const availability = document.querySelector("#availability");
const windows = document.querySelector("#windows");

// 닫힌 다각형의 경계에 있거나 오른쪽으로 뻗은 반직선이 변을 홀수 번 지나면 포함한다.
function contains(ring, [x, y]) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    const cross = (x - ax) * (by - ay) - (y - ay) * (bx - ax);
    if (cross === 0 && (x - ax) * (x - bx) <= 0 && (y - ay) * (y - by) <= 0) return true;
    if ((ay > y) !== (by > y) && (cross < 0) === (by > ay)) inside = !inside;
  }
  return inside;
}

function intersectsWalkway(ring, path) {
  if (path.some(p => contains(ring, p))) return true;
  const side = ([x,y], [u,v], [a,b]) => (u-x)*(b-y) - (v-y)*(a-x);
  for (let i = 1; i < path.length; i++) {
    const a = path[i-1], b = path[i];
    for (let j = 1; j < ring.length; j++) {
      const c = ring[j-1], d = ring[j];
      if (side(a,b,c) * side(a,b,d) <= 0 && side(c,d,a) * side(c,d,b) <= 0 &&
          [0,1].every(k => Math.max(a[k],b[k]) >= Math.min(c[k],d[k]) &&
                           Math.max(c[k],d[k]) >= Math.min(a[k],b[k]))) return true;
    }
  }
  return false;
}

function offset(ring, xy) {
  const xs = ring.map(([x]) => x);
  return (Math.min(...xs) + Math.max(...xs)) / 2 - xy[0];
}

function displacement([x, y], [u, v]) {
  const distance = Math.hypot(u - x, v - y);
  if (!distance) return "제자리 · 0 m";
  const octant = Math.round(Math.atan2(v - y, u - x) * 4 / Math.PI);
  const direction = ["동쪽", "북동쪽", "북쪽", "북서쪽", "서쪽", "남서쪽", "남쪽", "남동쪽"];
  return `${direction[(octant + 8) % 8]} ${+distance.toFixed(1)} m`;
}

function errorAt(frames, xy, minute) {
  const frame = frames.get(minute);
  if (frame && contains(frame.ring, xy)) return Math.abs(offset(frame.ring, xy));
}

function shootingWindows(frames, xy) {
  return rangesBetween(+slider.min, +slider.max, m => errorAt(frames, xy, m));
}

function validRing(r) {
  return Array.isArray(r) && (!r.length || (r.length >= 4 &&
    r.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) &&
    r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]));
}

const retry = document.querySelector("#retry");
const message = document.querySelector("#load-message");

async function loadMap() {
  retry.disabled = true;
  let response;
  let data;
  try {
    response = await fetch("examples/lakeside.json");
    if (!response.ok) throw new Error();
    data = await response.json();
  } catch (error) {
    const reason = !response ? "네트워크 연결을 확인하세요."
      : !response.ok ? `서버 응답: HTTP ${response.status}.` : "자료 형식이 올바르지 않습니다.";
    message.textContent = `호숫가 자료를 불러오지 못했습니다. ${reason}`;
    retry.hidden = false;
    retry.disabled = false;
    console.error(error);
    return;
  }
  showMap(data);
  document.querySelector("#load-state").hidden = true;
  document.querySelector("#lake-content").hidden = false;
  if (!retry.hidden) slider.focus();
}

function showMap(data) {
  const { bounds, shoreline, walkway, places } = data;
  const scene = new URLSearchParams(location.search).get("scene") === "wait" ? data.waitingScene : null;
  const alternatives = scene ? scene.alternatives : data.alternatives;
  if (scene) {
    const link = document.querySelector("#modes a");
    link.href = "./";
    link.textContent = "기본 예제로 돌아가기";
    slider.min = 8;
    slider.max = 22;
    document.querySelector("#period").replaceChildren(new Option("비교 18:08–18:22", "1095"));
  }
  const frames = new Map();
  if (scene) {
    const valid = Number.isFinite(scene.front?.eastPerMinute) && validRing(scene.front.ring);
    for (let m = +slider.min; m <= +slider.max; m++) {
      if (!valid) {
        frames.set(m, { ring: [], invalid: true });
        continue;
      }
      const dx = scene.front.eastPerMinute * (m - 15);
      frames.set(m, { ring: scene.front.ring.map(([x, y]) => [x + dx, y]) });
    }
  } else {
    for (const frame of data.frames) {
      if (!/^20:(1\d|20)$/.test(frame?.time)) continue;
      const minute = Number(frame.time.slice(3));
      frames.set(minute, validRing(frame.ring) ? frame : { ring: [], invalid: true });
    }
  }
  const [left, bottom, right, top] = bounds;
  const width = right - left;
  const height = top - bottom;
  const point = ([x, y]) => `${x - left},${top - y}`;
  const points = (line) => line.map(point).join(" ");

  map.setAttribute("viewBox", `0 0 ${width} ${height}`);
  document.querySelector("#shore").setAttribute("points", points(shoreline));
  document.querySelector("#lake").setAttribute("points", `${points(shoreline)} ${width},${height} 0,${height}`);
  document.querySelector("#walk").setAttribute("points", points(walkway));
  document.querySelector("#segment").setAttribute("points", points(walkway));
  const markers = document.querySelector("#places");
  const lake = [...shoreline, [right, bottom], [left, bottom], shoreline[0]];
  const candidates = document.querySelector("#candidates");
  const excluded = document.querySelector("#excluded");
  const pathInfo = document.querySelector("#path-info");
  const segment = document.querySelector("#segment");
  const controls = document.querySelector("#layers");
  const all = document.querySelector("#all-layers");
  const overlay = document.querySelector("#alternatives");
  const verdicts = document.querySelector("#verdicts");
  const options = Array.isArray(alternatives) ? alternatives.slice(0, 3) : [];
  const layers = [{ name: "앞턱" }, ...options].map((option, i) => {
    const invalid = i > 0 && (!Number.isFinite(option?.eastPerMinute) ||
      !Array.isArray(option.regions) || !option.regions.length ||
      !option.regions.every(shape => ["일치", "가림", "미확인"].includes(shape?.state) &&
        validRing(shape.ring) && shape.ring.length));
    const number = "①②③④"[i];
    const dash = ["none", "18 8", "3 7", "18 6 3 6"][i];
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = i === 0 || !!scene;
    const sample = document.createElementNS(map.namespaceURI, "svg");
    sample.setAttribute("aria-hidden", "true");
    sample.setAttribute("viewBox", "0 0 64 6");
    const line = document.createElementNS(map.namespaceURI, "path");
    line.setAttribute("d", "M0 3H64");
    line.setAttribute("stroke", "#007d75");
    line.setAttribute("stroke-width", "5");
    line.setAttribute("stroke-dasharray", dash);
    sample.append(line);
    label.append(input, `${number} ${option?.name ?? "전경"}`, sample);
    controls.append(label);
    const choice = document.createElement("button");
    choice.hidden = true;
    document.querySelector("#choices").append(choice);
    const lineName = ["실선", "파선", "점선", "일점쇄선"][i];
    return { ...option, input, number, dash, lineName, invalid, choice };
  });
  const spotMode = document.querySelector("#spot-mode");
  const timeMode = document.querySelector("#time-mode");
  const move = document.querySelector("#move");
  const preview = document.querySelector("#preview");
  const focusLayer = document.querySelector("#focus-layer");
  let focused = layers[0];
  let fixedTime = false;
  for (const layer of layers) {
    layer.choice.onclick = () => {
      pause();
      focused = layer;
      showMinute();
    };
  }
  for (const mode of [spotMode, timeMode]) {
    mode.onclick = () => {
      pause();
      fixedTime = mode === timeMode;
      spotMode.setAttribute("aria-pressed", String(!fixedTime));
      timeMode.setAttribute("aria-pressed", String(fixedTime));
      showPosition();
      showMinute();
    };
  }
  controls.onchange = event => {
    pause();
    if (event.target === all) for (const { input } of layers) input.checked = all.checked;
    if (event.target.checked && event.target !== all) focused = layers.find(l => l.input === event.target);
    if (!focused?.input.checked) focused = layers.find(l => l.input.checked);
    showMinute();
  };

  let pinned;
  function shapesAt(layer, minute) {
    if (layer.invalid) return [];
    if (!layer.regions) {
      const frame = frames.get(minute);
      return frame && !frame.invalid ? [{ ring: frame.ring, state: "일치" }] : [];
    }
    const dx = layer.eastPerMinute * (minute - 15);
    return layer.regions.map(({ state, ring }) => ({
      state, ring: ring.map(([x, y]) => [x + dx, y]),
    }));
  }

  function regionAt(shapes, xy) {
    return shapes.findLast(shape => contains(shape.ring, xy));
  }

  function frameState(frame) {
    return !frame ? "미계산" : frame.invalid ? "자료 오류" : frame.ring.length ? "후보 범위" : "후보 없음";
  }

  // 가상 자료의 일치 영역 중심을 대표 표본으로 쓰되 실제 판정도 다시 확인한다.
  function destination(shapes) {
    let nearest;
    for (const { state, ring } of shapes) {
      if (state !== "일치" || !ring.length) continue;
      const ys = ring.map(([, y]) => y);
      const xy = [offset(ring, [0, 0]), (Math.min(...ys) + Math.max(...ys)) / 2];
      if (xy[0] < left || xy[0] > right || xy[1] < bottom || xy[1] > top ||
          regionAt(shapes, xy)?.state !== "일치" || reasonFor(xy, places.find(p =>
            p.xy[0] === xy[0] && p.xy[1] === xy[1]))) continue;
      const distance = Math.hypot(xy[0] - pinned[0], xy[1] - pinned[1]);
      if (!nearest || distance < nearest.distance) nearest = { xy, distance };
    }
    return nearest?.xy;
  }

  function showPlans(minute) {
    move.setAttribute("visibility", "hidden");
    preview.hidden = true;
    focusLayer.textContent = focused ? `${focused.number} ${focused.name} · ${focused.lineName}` : "전경 숨김";
    const basis = document.querySelector("#basis");
    basis.textContent = !focused ? "비교할 전경을 선택하세요." : !pinned ? "지도에서 출발점을 고르세요."
      : restriction ? `추천 제외 · ${restriction} · 다른 출발점을 선택하세요.`
      : fixedTime ? "보라색 원은 일치 영역의 중심 표본입니다. 주황색 출발점부터 직선거리이며 통행 여부는 미확인입니다."
      : "주황색 위치에서 최적 시각까지 남은 시간입니다. 전경을 눌러도 시각은 그대로입니다.";
    for (const layer of layers) {
      const { choice, number, name } = layer;
      choice.hidden = !pinned || !layer.input.checked;
      if (choice.hidden) {
        choice.replaceChildren();
        choice.removeAttribute("aria-pressed");
        continue;
      }
      choice.setAttribute("aria-pressed", String(layer === focused));
      choice.textContent = `${number} ${name}`;
      const detail = text => {
        const line = document.createElement("small");
        line.textContent = text;
        choice.append(line);
      };
      if (restriction) {
        detail(`추천 제외 · ${restriction}`);
        continue;
      }
      const shapes = shapesAt(layer, minute);
      const xy = fixedTime ? destination(shapes) : pinned;
      const shape = xy && regionAt(shapes, xy);
      const state = layer.invalid ? "자료 오류" : !layer.regions && !shapes[0]?.ring.length
        ? frameState(frames.get(minute)) : shape?.state ??
        (fixedTime ? shapes.find(s => s.state !== "일치")?.state ?? "일치 없음" : "범위 밖");
      if (fixedTime || layer.invalid) {
        detail(xy && !layer.invalid ? `직선 · ${displacement(pinned, xy)}` : state);
      } else {
        const reasons = new Set();
        const unknown = new Set();
        const intervals = rangesBetween(+slider.min, +slider.max, m => {
          const regions = shapesAt(layer, m);
          const match = regionAt(regions, pinned);
          if (match?.state === "일치") return Math.abs(offset(match.ring, pinned));
          if (!regions.length || match?.state === "미확인") unknown.add(m);
          if (!regions.length || match) reasons.add(match?.state ?? frameState(frames.get(m)));
        });
        for (const { start, best, end } of intervals) {
          const wait = best < minute ? `${minute - best}분 전` : best === minute ? "지금" : `${best - minute}분 대기`;
          const from = start === +slider.min || unknown.has(start - 1) ? "첫 확인" : "시작";
          const until = end === +slider.max || unknown.has(end + 1) ? "마지막 확인" : "종료";
          detail(`${from} ${label(start)} · 최적 ${label(best)} · ${until} ${label(end)} (${wait})`);
        }
        if (reasons.size) detail([...reasons].join(" · ") + " 구간 있음");
        else if (!intervals.length) detail("일치 없음");
      }
      if (layer !== focused) continue;
      preview.hidden = false;
      preview.querySelector("figcaption").textContent = `예상 사진 · ${number} ${label(minute)} · ${state}`;
      const ring = shape?.ring ?? shapes.find(s => s.state === "일치")?.ring;
      const dx = xy && ring?.length && !["가림", "미확인"].includes(state) ? offset(ring, xy) : undefined;
      const dot = preview.querySelector("i");
      dot.hidden = dx === undefined || Math.abs(dx) > 250;
      if (!dot.hidden) dot.style.left = `${50 + dx / 5}%`;
      preview.querySelector("small").textContent = xy
        ? `${xy.join(", ")} m · 북향 모식도 · ${dx === undefined ? state : `범위 중심까지 좌우 ${dx} m${dot.hidden ? " (화면 밖)" : ""}`}`
        : "확인된 후보 없음";
      if (!fixedTime || !xy) continue;
      const line = move.querySelector("line");
      const circle = move.querySelector("circle");
      line.setAttribute("x1", pinned[0] - left);
      line.setAttribute("y1", top - pinned[1]);
      line.setAttribute("x2", xy[0] - left);
      line.setAttribute("y2", top - xy[1]);
      circle.setAttribute("transform", `translate(${point(xy)})`);
      move.setAttribute("visibility", "visible");
    }
  }
  function showLayers(minute, ring, state) {
    const active = layers.filter(layer => layer.input.checked);
    all.checked = active.length === layers.length;
    all.indeterminate = active.length > 0 && !all.checked;
    overlay.replaceChildren();
    verdicts.textContent = !active.length ? "표시할 전경을 선택하세요." : pinned ? "" : "위치를 고르면 전경별 판정이 표시됩니다.";
    area.setAttribute("points", layers[0].input.checked ? points(ring) : "");
    let hasRange = false;
    let hasUnknown = false;
    const errors = [];
    for (const layer of active) {
      const { number, dash, regions, invalid } = layer;
      const shapes = shapesAt(layer, minute);
      let result = (pinned && regionAt(shapes, pinned)?.state) || (regions || ring.length ? "범위 밖" : state);
      if (invalid) result = "자료 오류";
      if (invalid || (!regions && ["자료 오류", "미계산"].includes(state))) errors.push(number + " " + result);
      for (const shape of shapes) {
        if (shape.state === "일치" && shape.ring.length) hasRange = true;
        if (shape.state === "미확인") hasUnknown = true;
        if (!regions) continue;
        const polygon = document.createElementNS(map.namespaceURI, "polygon");
        polygon.setAttribute("points", points(shape.ring));
        polygon.setAttribute("stroke", "#00655f");
        polygon.setAttribute("stroke-width", "4");
        polygon.setAttribute("stroke-dasharray", dash);
        polygon.setAttribute("fill", shape.state === "가림" ? "#73504a" : shape.state === "미확인" ? "url(#uncertain)" : "#00ceb9");
        polygon.setAttribute("fill-opacity", shape.state === "일치" ? ".32" : ".8");
        overlay.append(polygon);
      }
      if (shapes[0]?.ring.length && (!scene || layer === focused)) {
        const [x, y] = shapes[0].ring[0];
        // 이동점과 지점 이름을 피해 호수 쪽 또는 북쪽 여백에 번호를 맞춘다.
        const anchor = [x + 38, y < walkway[0][1] ? bottom + 85 : top - 90];
        const tag = document.createElementNS(map.namespaceURI, "text");
        tag.classList.toggle("focused", layer === focused);
        tag.setAttribute("transform", `translate(${point(anchor)})`);
        tag.textContent = number;
        overlay.append(tag);
      }
      if (pinned) {
        const row = document.createElement("span");
        row.textContent = `${number} ${result}`;
        verdicts.append(row);
      }
    }
    const summary = hasRange ? "후보 범위" : hasUnknown ? "미확인" : active.length ? "후보 없음" : "전경 숨김";
    status.textContent = active.length === 1 && active[0] === layers[0] ? state
      : [hasRange || !errors.length ? summary : "", ...errors].filter(Boolean).join(" · ");
  }
  const siteMarkers = new Map();
  const placeRanges = new Map();
  const trip = document.querySelector("#trip");
  const period = document.querySelector("#period");
  const departure = document.querySelector("#departure");
  const setup = document.querySelector("#setup");
  const travel = new Map();
  const clock = m => Number(period.value) + m - 15;
  function label(m) {
    const minutes = clock(m);
    return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, "0")).join(":");
  }
  const knownAccess = place => place?.access === "mapped" && typeof place.evidence === "string" && !!place.evidence.trim();
  function accessInfo(place) {
    const access = place?.access === "prohibited" ? "" : knownAccess(place) ? "접근 근거 있음" : "접근 미확인";
    const night = place?.nightAccess === "prohibited" ? "야간 출입 금지" :
      place?.nightAccess === "open" ? "야간 개방" : "야간 개방 미확인";
    return [access, place?.evidence, `출처: ${place?.source || "미확인"}`, night].filter(Boolean).join(" · ");
  }
  const measured = minute => {
    const frame = frames.get(minute);
    return frame && !frame.invalid;
  };
  function timing(place, minute, range) {
    const input = travel.get(place);
    const move = input?.validity.valid ? input.valueAsNumber : NaN;
    const [hour, minuteOfHour] = departure.value.split(":").map(Number);
    const ready = hour * 60 + minuteOfHour + move + setup.valueAsNumber;
    if (!Number.isFinite(ready) || !setup.validity.valid || !departure.validity.valid) {
      return { text: `${Number.isFinite(move) ? "출발·준비 시간 확인 필요" : "이동 시간 미확인"} · 시간 여유 미확인` };
    }
    const margin = clock(minute) - ready;
    const describe = n => n < 0 ? `${-n}분 부족` : `${n}분 여유`;
    const end = measured(range.end + 1) ? `${label(range.end)}까지 ${describe(clock(range.end) - ready)}` : "미확인";
    return { margin, text: `목표 ${label(minute)}까지 ${describe(margin)} · 촬영 종료 ${end}` };
  }
  const reasonFor = (xy, place) => {
    if (place?.access === "prohibited" || place?.nightAccess === "prohibited") return "출입 금지";
    if (place?.surface === "water" || contains(lake, xy)) return "수면";
    if (place?.surface === "building") return "건물 내부";
    return "";
  };
  for (const place of places) {
    const { name, xy } = place;
    placeRanges.set(place, shootingWindows(frames, xy));
    if (!reasonFor(xy, place)) {
      const field = document.createElement("label");
      const input = setup.cloneNode();
      input.value = "";
      input.id = `travel-${place.id}`;
      field.append(`${name} 이동(분)`, input);
      trip.append(field);
      travel.set(place, input);
    }
    const marker = document.createElementNS(map.namespaceURI, "g");
    marker.setAttribute("transform", `translate(${point(xy)})`);
    marker.setAttribute("tabindex", "0");
    marker.setAttribute("role", "button");
    const dot = document.createElementNS(map.namespaceURI, "circle");
    dot.setAttribute("r", "10");
    dot.setAttribute("fill", "#183a40");
    const label = document.createElementNS(map.namespaceURI, "text");
    const labelY = place.id === "deck" ? "68" : "-25";
    label.setAttribute("y", labelY);
    label.textContent = !reasonFor(xy, place) && !knownAccess(place) ? `${name} · 접근 미확인` : name;
    // 표식과 이름 사이를 눌러도 아래 후보 영역이 아닌 같은 지점을 고른다.
    const hitLine = document.createElementNS(map.namespaceURI, "line");
    hitLine.setAttribute("y2", labelY);
    hitLine.setAttribute("stroke", "transparent");
    hitLine.setAttribute("stroke-width", "20");
    marker.append(hitLine, dot, label);
    marker.classList.toggle("restricted", !!reasonFor(xy, place));
    marker.dataset.site = place.id;
    marker.setAttribute("aria-label", label.textContent);
    markers.append(marker);
    const shortcut = document.createElement("button");
    shortcut.textContent = name;
    shortcut.onclick = () => select(xy, place);
    document.querySelector("#shortcuts").append(shortcut);
    siteMarkers.set(place, { marker, shortcut });
    marker.addEventListener("click", (event) => {
      event.stopPropagation();
      select(xy, place);
    });
    marker.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select(xy, place);
      }
    });
  }

  let selectedSite, restriction = "", pathSelected = false;
  function highlightPath() {
    pathSelected = !pathSelected;
    segment.setAttribute("stroke-width", pathSelected ? 18 : 12);
    pathInfo.setAttribute("aria-pressed", String(pathSelected));
  }
  pathInfo.onclick = highlightPath;
  segment.onclick = highlightPath;
  function showSites(minute, ring, state) {
    candidates.replaceChildren();
    excluded.replaceChildren();
    pathInfo.hidden = !layers[0].input.checked || !intersectsWalkway(ring, walkway);
    if (pathInfo.hidden && pathSelected) highlightPath();
    const ranked = [];
    for (const place of places) {
      const { marker, shortcut } = siteMarkers.get(place);
      marker.classList.toggle("selected", selectedSite === place);
      shortcut.setAttribute("aria-pressed", String(selectedSite === place));
      const reason = reasonFor(place.xy, place);
      if (reason) {
        const row = document.createElement("div");
        row.textContent = `${place.name} · 추천 제외: ${reason} · ${accessInfo(place)}`;
        excluded.append(row);
        continue;
      }
      const range = placeRanges.get(place).find(r => r.start <= minute && r.end >= minute);
      if (!range) continue;
      const span = range.start === range.end || !measured(range.start - 1) || !measured(range.end + 1)
        ? null : range.end - range.start;
      ranked.push({place, known: knownAccess(place), span, ...timing(place, minute, range)});
    }
    const readiness = margin => margin == null ? 0 : margin >= 0 ? 1 : -1;
    ranked.sort((a, b) => readiness(b.margin) - readiness(a.margin) || b.known - a.known ||
      (b.span ?? -1) - (a.span ?? -1) ||
      (b.place.widthMeters ?? -1) - (a.place.widthMeters ?? -1));

    for (const { place, span, text, margin } of ranked) {
      const { id, name, widthMeters } = place;
      const row = document.createElement("li");
      const choice = document.createElement("button");
      choice.value = id;
      const title = document.createElement("strong");
      title.textContent = name;
      const detail = document.createElement("small");
      const result = document.createElement("small");
      result.textContent = text;
      result.classList.toggle("short", margin < 0);
      const length = span === null ? "미확인" : `${span}분`;
      const width = widthMeters == null ? "미확인" : `${widthMeters} m`;
      detail.textContent = `구도 유지 ${length} · 설 수 있는 폭 ${width}`;
      choice.append(title, accessInfo(place), result, detail);
      choice.setAttribute("aria-pressed", String(selectedSite === place));
      choice.onclick = () => {
        pause();
        select(place.xy, place);
        candidates.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      };
      row.append(choice);
      candidates.append(row);
    }
    if (!ranked.length) candidates.textContent = ring.length ? "추천 지점 없음" : state;
  }

  const { pause, jump } = playback(slider, button, showMinute);
  const earlier = document.querySelector("#earlier");
  const later = document.querySelector("#later");
  earlier.onclick = () => jump(slider.valueAsNumber - 1);
  later.onclick = () => jump(slider.valueAsNumber + 1);
  const compare = comparison(slider, pause, label,
    "가상 예시 · 북향, 눈높이 1.6 m 가정 · 같은 가로 500 m 축척에서 전경 기준(+)과 범위 중심(노란 점)의 좌우 차이만 표시합니다. 실제 렌즈·천체 계산은 후지산 지도를 이용하세요.");
  let ranges = [];

  function showPosition() {
    const target = fixedTime ? "출발점" : "고정 위치";
    document.querySelector("#location").textContent = pinned
      ? [target, selectedSite?.name, `${pinned.join(", ")} m`].filter(Boolean).join(" · ")
      : "지도나 좌표로 위치를 고르세요.";
  }

  function select(xy, place) {
    pause();
    pinned = xy;
    selectedSite = place;
    restriction = xy ? reasonFor(xy, place) : "";
    clear.disabled = !xy;
    pin.setAttribute("visibility", xy ? "visible" : "hidden");
    if (xy) pin.setAttribute("transform", `translate(${point(xy)})`);
    showPosition();
    ranges = xy && !restriction ? (placeRanges.get(place) ?? shootingWindows(frames, xy)) : [];
    compare(xy && !restriction ? {
      key: xy.join(","),
      name: place?.name ?? `고정 위치 ${xy.join(", ")} m`,
      aspect: 3 / 2,
      access: accessInfo(place),
      timing: (m, range) => timing(place, m, range).text,
      errorAt: m => errorAt(frames, xy, m),
      view(m) {
        const frame = frames.get(m);
        const direction = `${xy.join(", ")} m · 북향 · 눈높이 1.6 m · 지형·건물 미확인`;
        if (!frame?.ring.length) {
          const state = !frame ? "미계산" : frame.invalid ? "자료 오류" : "후보 없음";
          return { state, direction, error: "정렬 오차 미확인" };
        }
        const dx = offset(frame.ring, xy);
        return {
          state: contains(frame.ring, xy) ? "구도 일치" : "범위 밖",
          direction, x: 50 + dx / 5, y: 50,
          error: `좌우 오차 ${Math.abs(dx)} m` + (Math.abs(dx) > 250 ? " · 화면 밖" : ""),
        };
      },
    } : null);
    showWindows();
    showMinute();
  }

  function showWindows() {
    const ticks = [+slider.min, 15, +slider.max];
    document.querySelectorAll(".ticks span").forEach((tick, i) => tick.textContent = label(ticks[i]));
    windows.replaceChildren();
    for (const { start, best, end } of ranges) {
      const row = document.createElement("button");
      const from = measured(start - 1) ? "시작" : "첫 확인";
      const until = measured(end + 1) ? "종료" : "마지막 확인";
      row.innerHTML = `<span>${from} ${label(start)}</span><strong>최적 ${label(best)}</strong><span>${until} ${label(end)}</span>`;
      row.addEventListener("click", () => jump(best));
      windows.append(row);
    }
  }

  trip.addEventListener("input", event => {
    pause();
    if (event.target === period) showWindows();
    showMinute();
  });

  function selectPoint(xy) {
    select(xy, places.find(p => p.xy[0] === xy[0] && p.xy[1] === xy[1]));
  }
  const coordinates = document.querySelector("#coordinates");
  const enterPoint = document.querySelector("#enter-point");
  const { east, north } = coordinates.querySelector("form").elements;
  east.min = left;
  east.max = right;
  north.min = bottom;
  north.max = top;
  east.before(` · ${left}–${right}`);
  north.before(` · ${bottom}–${top}`);
  enterPoint.disabled = false;
  enterPoint.onclick = () => {
    pause();
    [east.value, north.value] = pinned ?? ["", ""];
    coordinates.showModal();
  };
  document.querySelector("#cancel-point").onclick = () => coordinates.close();
  coordinates.onsubmit = () => selectPoint([east.valueAsNumber, north.valueAsNumber]);
  map.addEventListener("click", (event) => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(map.getScreenCTM().inverse());
    selectPoint([Math.round(left + x), Math.round(top - y)]);
  });
  clear.addEventListener("click", () => {
    select(null);
    enterPoint.focus();
  });

  const bring = document.querySelector("#importTime");
  bring.onclick = () => {
    try {
      sessionStorage.setItem("lakeStartTime", label(slider.valueAsNumber));
      location.assign("plan.html?import=lake");
    } catch {
      document.querySelector("#importError").textContent = "브라우저 저장 설정을 확인하세요.";
    }
  };

  function showMinute() {
    const selected = label(slider.valueAsNumber);
    const frame = frames.get(slider.valueAsNumber);
    const ring = frame?.ring ?? [];
    time.value = selected;
    bring.textContent = `${selected} 가져오기`;
    slider.setAttribute("aria-valuetext", selected);
    const state = frameState(frame);
    const minute = slider.valueAsNumber;
    earlier.disabled = minute === +slider.min;
    later.disabled = minute === +slider.max;
    map.setAttribute("aria-label", `가상 호숫가 · ${focused?.number ?? "전경 숨김"} ${selected} · 보행로와 촬영 지점, 후보 범위`);
    showLayers(minute, ring, state);
    showPlans(minute);
    showSites(minute, ring, state);
    const current = ranges.some(({ start, end }) => start <= minute && minute <= end);
    availability.replaceChildren();
    if (restriction) {
      availability.textContent = "추천 제외 · " + restriction;
    } else if (!clear.disabled || !ring.length) {
      availability.textContent = !frame ? "현재 미계산 · 계산된 시각을 선택하세요."
        : frame.invalid ? "자료 오류 · 이 시각의 자료를 수정한 뒤 새로고침하세요."
        : current ? "현재 구도 일치" : "현재 후보 없음";
      if (!selectedSite) availability.append(" · 접근 미확인 · 이동 시간 미확인");
    }
    if (!restriction && (clear.disabled ? !ring.length : !current)) {
      let next = ranges.find(({ start }) => start > minute)?.start;
      if (clear.disabled) {
        for (let i = minute + 1; i <= Number(slider.max); i++) {
          if (frames.get(i)?.ring.length) {
            next = i;
            break;
          }
        }
      }
      if (next) {
        const link = document.createElement("button");
        link.textContent = `다음 가능 시각 ${label(next)}`;
        link.addEventListener("click", () => {
          jump(next);
          slider.focus();
        });
        availability.append(link);
      } else if (frame && !frame.invalid) {
        availability.append(" · 이전 시각을 확인하세요.");
      }
    }
  }

  const deck = places.find((place) => place.id === "deck");
  select(deck?.xy, deck);
}

retry.addEventListener("click", () => {
  message.textContent = "호숫가 자료를 다시 불러오는 중입니다.";
  loadMap();
});
if (!document.querySelector("#load-state").hidden) loadMap();
