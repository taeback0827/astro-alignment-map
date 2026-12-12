import { playback, rangesBetween } from "./timeline.js";
import { comparison } from "./compare.js";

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

function errorAt(frames, xy, minute) {
  const frame = frames.get(`20:${minute}`);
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

async function loadMap() {
  const response = await fetch("examples/lakeside.json");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { bounds, shoreline, walkway, places, frames: samples, alternatives } = await response.json();
  const frames = new Map();
  for (const frame of samples) {
    const valid = validRing(frame?.ring);
    if (frame?.time) frames.set(frame.time, valid ? frame : { ring: [], invalid: true });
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
    input.checked = i === 0;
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
    return { ...option, input, number, dash, invalid };
  });
  controls.onchange = event => {
    if (event.target === all) for (const { input } of layers) input.checked = all.checked;
    showMinute();
  };

  let pinned;
  function showLayers(minute, ring, state) {
    const active = layers.filter(layer => layer.input.checked);
    all.checked = active.length === layers.length;
    all.indeterminate = active.length > 0 && !all.checked;
    overlay.replaceChildren();
    verdicts.textContent = !active.length ? "표시할 전경을 선택하세요." : pinned ? "고정 위치" : "지도를 눌러 전경별 판정을 확인하세요.";
    area.setAttribute("points", layers[0].input.checked ? points(ring) : "");
    let hasRange = false;
    const errors = [];
    for (const { number, dash, regions, eastPerMinute, invalid } of active) {
      let result = regions || ring.length ? "범위 밖" : state;
      const dx = regions ? eastPerMinute * (minute - 15) : 0;
      const shapes = invalid ? [] : regions ?? [{ ring, state: "일치" }];
      if (invalid) result = "자료 오류";
      if (invalid || (!regions && ["자료 오류", "미계산"].includes(state))) errors.push(number + " " + result);
      for (const shape of shapes) {
        if (shape.state === "일치" && shape.ring.length) hasRange = true;
        if (pinned && contains(shape.ring, [pinned[0] - dx, pinned[1]])) result = shape.state;
        if (!regions) continue;
        const polygon = document.createElementNS(map.namespaceURI, "polygon");
        polygon.setAttribute("points", points(shape.ring));
        polygon.setAttribute("transform", `translate(${dx} 0)`);
        polygon.setAttribute("stroke", "#00655f");
        polygon.setAttribute("stroke-width", "4");
        polygon.setAttribute("stroke-dasharray", dash);
        polygon.setAttribute("fill", shape.state === "가림" ? "#73504a" : shape.state === "미확인" ? "url(#uncertain)" : "#00ceb9");
        polygon.setAttribute("fill-opacity", shape.state === "일치" ? ".32" : ".8");
        overlay.append(polygon);
      }
      if (shapes[0]?.ring.length) {
        const [x, y] = shapes[0].ring[0];
        const anchor = y < walkway[0][1] ? [x + dx + 38, y - 36] : [x + dx + 38, y + 16];
        const tag = document.createElementNS(map.namespaceURI, "text");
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
    status.classList.toggle("active", hasRange);
    const summary = hasRange ? "후보 범위" : active.length ? "후보 없음" : "전경 숨김";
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
    const frame = frames.get(`20:${minute}`);
    return frame && !frame.invalid;
  };
  function timing(place, minute, range) {
    const input = travel.get(place);
    const move = input?.validity.valid ? input.valueAsNumber : NaN;
    const ready = departure.valueAsNumber / 60000 + move + setup.valueAsNumber;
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
    label.setAttribute("y", "-25");
    label.textContent = !reasonFor(xy, place) && !knownAccess(place) ? `${name} · 접근 미확인` : name;
    marker.append(dot, label);
    marker.classList.toggle("restricted", !!reasonFor(xy, place));
    marker.dataset.site = place.id;
    marker.setAttribute("aria-label", label.textContent);
    markers.append(marker);
    siteMarkers.set(place, marker);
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
      siteMarkers.get(place).classList.toggle("selected", selectedSite === place);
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
  const compare = comparison(slider, pause, label,
    "가상 예시 · 북향, 눈높이 1.6 m 가정 · 같은 가로 500 m 축척에서 전경 기준(+)과 범위 중심(노란 점)의 좌우 차이만 표시합니다. 실제 렌즈·천체 계산은 후지산 지도를 이용하세요.");
  let ranges = [];

  function select(xy, place) {
    pinned = xy;
    selectedSite = place;
    restriction = xy ? reasonFor(xy, place) : "";
    clear.disabled = !xy;
    pin.setAttribute("visibility", xy ? "visible" : "hidden");
    if (xy) pin.setAttribute("transform", `translate(${point(xy)})`);
    document.querySelector("#location").textContent = xy
      ? `${place?.name ?? "고정 위치"} · ${xy[0]}, ${xy[1]} m`
      : "지도를 눌러 위치를 고정하세요.";
    ranges = xy && !restriction ? (placeRanges.get(place) ?? shootingWindows(frames, xy)) : [];
    compare(xy && !restriction ? {
      key: xy.join(","),
      name: place?.name ?? `고정 위치 ${xy.join(", ")} m`,
      aspect: 3 / 2,
      access: accessInfo(place),
      timing: (m, range) => timing(place, m, range).text,
      errorAt: m => errorAt(frames, xy, m),
      view(m) {
        const frame = frames.get(`20:${m}`);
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
    document.querySelectorAll(".ticks span").forEach((tick, i) => tick.textContent = label(10 + i * 5));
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

  map.addEventListener("click", (event) => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(map.getScreenCTM().inverse());
    const xy = [Math.round(left + x), Math.round(top - y)];
    select(xy, places.find(p => p.xy[0] === xy[0] && p.xy[1] === xy[1]));
  });
  clear.addEventListener("click", () => select(null));

  function showMinute() {
    const selected = label(slider.valueAsNumber);
    const frame = frames.get(`20:${slider.value}`);
    const ring = frame?.ring ?? [];
    time.value = selected;
    slider.setAttribute("aria-valuetext", selected);
    const state = !frame ? "미계산" : frame.invalid ? "자료 오류" : ring.length ? "후보 범위" : "후보 없음";
    const minute = slider.valueAsNumber;
    showLayers(minute, ring, state);
    showSites(minute, ring, state);
    const current = ranges.some(({ start, end }) => start <= minute && minute <= end);
    availability.replaceChildren();
    if (restriction) {
      availability.textContent = "추천 제외 · " + restriction;
    } else if (!clear.disabled) {
      availability.textContent = !frame ? "현재 미계산" : frame.invalid ? "자료 오류" : current ? "현재 구도 일치" : "현재 후보 없음";
      if (!selectedSite) availability.append(" · 접근 미확인 · 이동 시간 미확인");
    }
    if (!restriction && (clear.disabled ? !ring.length : !current)) {
      let next = ranges.find(({ start }) => start > minute)?.start;
      if (clear.disabled) {
        for (let i = minute + 1; i <= Number(slider.max); i++) {
          if (frames.get(`20:${i}`)?.ring.length) {
            next = i;
            break;
          }
        }
      }
      if (next) {
        const link = document.createElement("button");
        link.textContent = `다음 가능 시각 ${label(next)}`;
        link.addEventListener("click", () => jump(next));
        availability.append(link);
      }
    }
  }

  const deck = places.find((place) => place.id === "deck");
  select(deck?.xy, deck);
}

loadMap().catch((error) => {
  status.textContent = "가상 자료를 불러오지 못했습니다.";
  console.error(error);
});
