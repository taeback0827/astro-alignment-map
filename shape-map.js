import { buildings, latLon } from "./roof.js";
import { viewpoint } from "./alignment.js";
import { fujiVerdict } from "./fuji-data.js";
import { segmentPoint } from "./foreground.js";
import { terrainSuggestions, outlineSuggestions } from "./ridge.js";

const $ = id => document.getElementById(id);

export function boundaryError({ type, vertices }) {
  const area = type === "area";
  const n = vertices.length;
  const missing = (area ? 3 : 2) - n;
  if (missing > 0) return `${n + 1}번부터 꼭짓점을 ${missing}개 더 지정하세요.`;
  const edges = [];
  for (let i = 0; i < (area ? n : n - 1); i++) {
    const j = (i + 1) % n;
    const a = vertices[i], b = vertices[j];
    const label = `${i + 1}–${j + 1}번`;
    if (a[0] === b[0] && a[1] === b[1]) {
      if (a[2] === b[2]) return `${label} 꼭짓점이 중복됩니다.`;
      // 수직 변은 평면 교차 검사에서만 제외하고 두 높이는 모두 유지한다.
    } else edges.push({ a, b, label });
  }
  if (!area) return "";
  const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const overlaps = (a, b, c, d) => Math.max(Math.min(a, b), Math.min(c, d)) <=
    Math.min(Math.max(a, b), Math.max(c, d));
  for (const [i, { a, b, label }] of edges.entries()) {
    for (let j = i + 2; j < edges.length; j++) {
      if (!i && j === edges.length - 1) continue;
      const { a: c, b: d } = edges[j];
      if (overlaps(a[0], b[0], c[0], d[0]) && overlaps(a[1], b[1], c[1], d[1]) &&
          side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0) {
        return `${label} 변과 ${edges[j].label} 변이 교차합니다.`;
      }
    }
  }
  const twiceArea = edges.reduce((sum, { a, b }) => sum + side(vertices[0], a, b), 0);
  if (!twiceArea) return `1–${n}번 경계의 면적이 0입니다.`;
  return "";
}

// 기존 계획의 좌표 배열과 고정 번호는 그대로 두고, 원자료는 첫 편집 때 분리한다.
function vertexData(shape) {
  return shape.vertexData ??= shape.vertices.map((p, i) => ({
    id: i + 1, source: shape.source, originalM: p[2],
  }));
}

function correct(shape, index, correction) {
  const data = vertexData(shape)[index];
  if (correction) data.correction = correction;
  else delete data.correction;
  shape.vertices[index][2] = correction ? correction.elevationM : data.originalM;
}

export function shapeMap(plan, sites, height, change) {
  let draft = structuredClone(plan.shape);
  let problem;
  const roof = plan.foreground === "building";
  const center = [plan.latitude, plan.longitude];
  const history = [];
  const geometry = $("geometry"), vertex = $("vertex"), source = $("source");
  const anchor = $("anchor"), z = $("z");
  const dialog = $("pinDelete"), replacement = $("replacement");
  const datum = roof ? "NAP" : "국토지리원";
  const reference = $("reference"), measured = $("measured"), accuracy = $("accuracy");
  const metres = value => Number.isFinite(value) ? `${Number(value.toFixed(4))} m` : "미확인";
  let cameraIndex;
  const edge = $("edge"), along = $("along"), unit = $("alongUnit");
  let map, drawing, results, preview, segmentDraft, lengthM;
  const panel = $("ridgeSuggestions");
  let lastProfile, terrain;
  const location = p => `${p[0].toFixed(6)}°, ${p[1].toFixed(6)}°`;
  function recommend(view) {
    const shape = draft;
    const area = shape.type === "area" && shape.source === "dem";
    const fixed = shape.rule === "segment" ? shape.segment.point :
      shape.rule === "fixed" && (shape.index === -1 ? shape.pin : shape.vertices[shape.index]);
    const state = view ? view.anchors[0].foreground : "촬영지 미선택";
    $("pinState").textContent = fixed
      ? `고정 · ${location(fixed)} · ${state} — 다른 번호를 채택할 때까지 유지합니다.`
      : "채택한 위치를 모든 촬영지의 기준으로 고정합니다.";
    const list = $("suggestions");
    list.replaceChildren();
    const scope = area ? "면 내부" : shape.type === "area" ? "입력한 경계선" : "능선";
    $("ridgeBasis").textContent = `${scope}의 해발 기준입니다. ` +
      (view ? "아래 윤곽은 선택한 촬영지에서 통과한 표본의 고도각 기준입니다."
        : "아래에서 촬영지를 고르면 보이는 윤곽도 추천합니다.");
    function append(rows, missing, outline) {
      if (!rows.length || missing) {
        const note = document.createElement("p");
        note.textContent = (outline ? "윤곽" : "해발") + (missing ? " · 자료 부족 구간 제외" : " · 후보 없음");
        list.append(note);
      }
      const counts = new Map();
      for (const { kind, value } of rows) {
        const key = kind + value;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const { kind, value, point, points } of rows) {
        const row = document.createElement("div");
        const button = document.createElement("button");
        button.textContent = `${++number}번 채택`;
        button.onclick = () => edit(s => {
          s.rule = "fixed";
          s.index = s.vertices.findIndex(p => p.every((v, i) => v === point[i]));
          if (s.index === -1) s.pin = [...point];
          else delete s.pin;
        });
        const info = document.createElement("span");
        const level = outline ? `${value.toFixed(5)}°` : `${value} m`;
        info.textContent = `${kind} · ${level}` + (counts.get(kind + value) > 1 ? " · 동점" : "");
        const detail = document.createElement("small");
        const reason = area && !outline
          ? kind === "봉우리" ? "둘레보다 높음" : "높은 지형 사이의 낮은 목"
          : kind === "봉우리" || kind === "윤곽 높은 곳" ? "양옆보다 높음" : "양옆보다 낮음";
        let range = "";
        if (points.length > 1) {
          const bounds = fn => [0, 1].map(i => fn(...points.map(p => p[i])));
          const [a, b] = area && !outline ? [bounds(Math.min), bounds(Math.max)] : [points[0], points.at(-1)];
          range = `평탄부 ${location(a)} ~ ${location(b)} · 대표 `;
        }
        detail.textContent = `${reason} · ${range}${location(point)}`;
        info.append(detail);
        row.append(button, info);
        list.append(row);
      }
    }
    let number = 0;
    append(terrain.result, terrain.missing, false);
    if (view) append(outlineSuggestions(view.columns),
      !view.columns.length || view.columns.some(c => c.top.foreground === "자료 부족"), true);
  }
  function refresh() {
    terrain = terrainSuggestions(draft, height);
    recommend(lastProfile);
  }
  $("suggest").onclick = refresh;
  $("sample").textContent = roof ? "델프트 지붕 면" : "정상부 예제";
  $("credit").hidden = !roof;
  source.options[0].disabled = roof;
  function setup() {
    map = L.map("shapeMap", { maxZoom: 21, zoomAnimation: false, scrollWheelZoom: false });
    const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 21, maxNativeZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    });
    $("base").onchange = e => e.target.checked ? streets.addTo(map) : streets.remove();
    if (roof) for (const block of buildings) {
      L.polygon(block.ring.map(latLon), { color: "#506967", weight: 1, interactive: false }).addTo(map);
    }
    L.circleMarker(center, { color: "#99420d", radius: 4, interactive: false }).addTo(map);
    drawing = L.layerGroup().addTo(map);
    results = L.layerGroup().addTo(map);
    preview = L.layerGroup().addTo(map);
    $("near").onclick = () => {
      const points = draft.vertices;
      if (points.length > 1) map.fitBounds(points, { padding: [32, 32], animate: false });
      else map.setView(center, roof ? 18 : 15);
    };
    $("all").onclick = () => map.fitBounds([center, ...draft.vertices, ...sites.map(s => [s.lat, s.lon])],
      { padding: [16, 16], animate: false });
    map.on("click", ({ latlng: { lat, lng } }) => {
      const index = Number(vertex.value);
      if (map.distance(center, [lat, lng]) > (roof ? 400 : 2500) ||
          (index < 0 && draft.vertices.length >= 24)) {
        $("drawingHint").textContent = `기준점에서 ${roof ? 400 : 2500} m 이내, 최대 24개까지 선택하세요.`;
        return;
      }
      editGeometry(shape => {
        const data = vertexData(shape);
        const source = shape.source === "dem" ? "dem" : "manual";
        const value = source === "dem" ? height(lat, lng) : z.valueAsNumber;
        const originalM = Number.isFinite(value) ? value : null;
        const i = index < 0 ? shape.vertices.length : index;
        data[i] = { id: data[i]?.id ?? shape.nextVertexId++, source, originalM };
        shape.vertices[i] = [lat, lng, originalM];
      });
    });
  }
  function edit(fn, selection) {
    history.push(structuredClone(draft));
    fn(draft);
    if (draft && draft.rule !== "segment") delete draft.segment;
    publish(selection);
  }
  function publish(selection) {
    render(selection);
    if (problem) return;
    plan.shape = structuredClone(draft);
    change();
  }
  function editGeometry(fn, selection) {
    edit(shape => {
      const before = history.at(-1)?.vertexData;
      fn(shape);
      if (!shape || !draft) return;
      const newIndex = i => shape.vertexData.findIndex(v => v.id === before[i]?.id);
      if (shape.index >= 0) shape.index = Math.max(0, newIndex(shape.index));
      if (shape.rule !== "segment") return;
      const segment = shape.segment;
      const start = newIndex(segment.start), end = newIndex(segment.end);
      const gap = Math.abs(start - end);
      if (start < 0 || end < 0 || (gap !== 1 && !(shape.type === "area" && gap === shape.vertices.length - 1))) {
        shape.rule = "fixed";
        shape.index = -1;
        shape.pin = segment.point;
      } else {
        shape.segment = segmentPoint(shape, start, end, segment.ratio, height);
      }
    }, selection);
  }
  function showSegment(segment) {
    segmentDraft = segment;
    $("insertVertex").disabled = !segment || draft.vertices.length >= 24;
    $("segmentEditor").hidden = $("reverseEdge").hidden = !segment;
    if (!segment) {
      preview.clearLayers();
      edge.value = "";
      return;
    }
    const { start, end, ratio } = segment;
    const points = draft.vertices;
    edge.value = Math.abs(start - end) === 1 ? Math.min(start, end) : points.length - 1;
    lengthM = map.distance(points[start], points[end]);
    unit.options[1].disabled = !lengthM;
    if (!lengthM) unit.value = "percent";
    along.max = unit.value === "meters" ? lengthM : 100;
    along.value = ratio === 1 ? along.max : +((ratio * Number(along.max)).toFixed(6));
    paintSegment();
  }
  function paintSegment() {
    preview.clearLayers();
    const { start, end, ratio, point, source } = segmentDraft;
    const points = draft.vertices;
    L.polyline([points[start], points[end]], { color: "#005e59", weight: 5, interactive: false }).addTo(preview);
    for (const i of [start, end]) {
      L.circleMarker(points[i], { radius: 7, color: "#005e59", fillOpacity: 1, interactive: false })
        .addTo(preview).bindTooltip(`${i === start ? "시작" : "끝"} ${i + 1}`, { permanent: true, direction: i === start ? "top" : "bottom" });
    }
    const valid = along.validity.valid;
    $("fixSegment").disabled = !valid;
    const status = $("segmentPreview");
    if (!valid) {
      status.textContent = `0부터 ${+Number(along.max).toFixed(6)} 사이의 값을 입력하세요.`;
      return;
    }
    L.circleMarker(point, { radius: 6, color: "#362600", fillColor: "#ffdf38", fillOpacity: 1, interactive: false }).addTo(preview);
    const label = source === "dem" ? "국토지리원 DEM" : `${source === "3dbag" ? "3DBAG" : "직접 입력"} 양 끝 보간`;
    const z = Number.isFinite(point[2]) ? `${+point[2].toFixed(3)} m` : "미확인";
    status.textContent = `${segmentDraft === draft.segment ? "고정" : "미리보기"} · ${start + 1}번 → ${end + 1}번 · ` +
      `${(lengthM * ratio).toFixed(2)} / ${lengthM.toFixed(2)} m (${+(ratio * 100).toFixed(5)}%) · ` +
      `${point[0].toFixed(7)}°, ${point[1].toFixed(7)}° · 해발 ${z} · ${label}`;
  }
  edge.onchange = () => {
    const start = Number(edge.value);
    showSegment(edge.value === "" ? draft.segment :
      segmentPoint(draft, start, (start + 1) % draft.vertices.length, 0.5, height));
  };
  $("reverseEdge").onclick = () => showSegment({ ...segmentDraft, start: segmentDraft.end, end: segmentDraft.start, ratio: 1 - segmentDraft.ratio });
  unit.onchange = () => showSegment(segmentDraft);
  along.oninput = () => {
    if (along.validity.valid) segmentDraft = segmentPoint(draft, segmentDraft.start, segmentDraft.end, along.valueAsNumber / Number(along.max), height);
    paintSegment();
  };
  $("fixSegment").onclick = () => edit(shape => {
    shape.segment = segmentDraft;
    shape.rule = "segment";
  });
  function elevation() {
    const shape = draft, index = Number(vertex.value);
    const p = shape.vertices[index];
    $("deleteVertex").disabled = !p;
    z.disabled = shape.source === "dem";
    const value = p ? p[2] : plan.elevationM;
    z.value = Number.isFinite(value) ? value : "";
    $("measurement").hidden = !p;
    if (!p) return;
    const data = shape.vertexData?.[index];
    const correction = data?.correction;
    const original = data ? data.originalM : value;
    const names = { manual: "직접 입력 · 추정", "3dbag": "3DBAG", dem: "국토지리원 DEM" };
    const status = !correction ? "원자료" : correction.kind === "estimate" ? "추정" : "실측";
    $("originalHeight").textContent = `${index + 1}번 · 원자료 ${names[data?.source ?? shape.source]} ${metres(original)}` +
      ` · 현재 ${status} ${metres(value)} (${datum})`;
    reference.replaceChildren(new Option("번호 선택", ""));
    shape.vertices.forEach((point, i) => {
      if (i !== index) reference.add(new Option(`${i + 1}번 · ${metres(point[2])}`, i));
    });
    const saved = correction?.kind === "estimate" ? null : correction;
    $("measureKind").value = saved?.kind ?? "absolute";
    reference.value = saved?.referenceId != null
      ? shape.vertexData.findIndex(v => v.id === saved.referenceId) : "";
    $("datum").value = saved?.datum ?? datum;
    measured.value = saved?.value ?? "";
    $("unit").value = saved?.unit ?? "m";
    accuracy.value = saved?.errorM ?? "";
    $("memo").value = saved?.memo ?? "";
    $("removeHeight").disabled = !correction;
    $("above").hidden = !roof || shape.vertices.length >= 24;
    previewHeight();
  }
  function previewHeight() {
    const shape = draft, index = Number(vertex.value);
    const point = shape.vertices[index];
    if (!point) return;
    const kind = $("measureKind").value, relative = kind === "difference";
    reference.parentElement.hidden = !relative;
    $("measureLabel").textContent = relative ? "높이 차 (+위 / −아래)" : "실측 해발";
    const base = shape.vertices[reference.value];
    const output = $("heightComparison");
    $("applyHeight").disabled = true;
    const baseData = shape.vertexData?.[reference.value];
    const baseDatum = baseData?.correction?.datum ?? baseData?.datum ?? datum;
    if ($("datum").value !== datum || (relative && baseDatum !== datum)) {
      output.textContent = `보류 · ${datum} 기준으로 측정한 값만 적용할 수 있습니다.`;
      return;
    }
    if (relative && !Number.isFinite(base?.[2])) {
      output.textContent = "보류 · 해발을 아는 기준점을 선택하세요.";
      return;
    }
    if (!measured.validity.valid || !accuracy.validity.valid) {
      output.textContent = "측정값을 입력하세요. 오차는 0 이상입니다.";
      return;
    }
    const value = measured.valueAsNumber, unit = $("unit").value;
    const elevationM = (relative ? base[2] : 0) + value / (unit === "cm" ? 100 : 1);
    if (!Number.isFinite(elevationM)) {
      output.textContent = "보류 · 측정값의 범위를 확인하세요.";
      return;
    }
    const data = shape.vertexData?.[index];
    const before = data ? data.originalM : point[2];
    const i = cameraIndex ?? Math.floor(sites.length / 2), camera = sites[i];
    const [latitude, longitude] = point;
    const angle = z => {
      if (!Number.isFinite(z)) return "미확인";
      const site = viewpoint({ ...plan, latitude, longitude, elevationM: z },
        camera.lat, camera.lon, height, camera.tripodM);
      return Number.isFinite(site.alt) && site.distance >= 1 ? `${site.alt.toFixed(3)}°` : "미확인";
    };
    output.textContent = `원자료 → 보정 · 해발 ${metres(before)} → ${metres(elevationM)}` +
      ` · 촬영 표본 ${i + 1}에서 고도각 ${angle(before)} → ${angle(elevationM)}`;
    $("applyHeight").disabled = false;
    const correction = { kind, datum, value, unit, elevationM,
      errorM: accuracy.value === "" ? null : accuracy.valueAsNumber, memo: $("memo").value };
    if (relative) {
      correction.referenceId = baseData?.id ?? Number(reference.value) + 1;
      correction.referenceM = base[2];
    }
    return correction;
  }
  $("measurement").oninput = previewHeight;
  $("applyHeight").onclick = () => {
    const correction = previewHeight();
    if (correction) editGeometry(shape => correct(shape, Number(vertex.value), correction));
  };
  $("removeHeight").onclick = () => editGeometry(shape => correct(shape, Number(vertex.value), null));
  $("above").onclick = () => {
    const i = Number(vertex.value) + 1;
    const [lat, lon] = draft.vertices[i - 1];
    editGeometry(shape => {
      shape.vertexData.splice(i, 0, { id: shape.nextVertexId++, source: "manual", originalM: null });
      shape.vertices.splice(i, 0, [lat, lon, null]);
    }, i);
  };
  function render(selection = vertex.value) {
    const shape = draft;
    problem = "";
    $("undo").disabled = !history.length;
    geometry.value = shape?.type ?? "point";
    $("drawing").hidden = $("outline").hidden = !shape;
    panel.hidden = roof || !shape;
    if (!shape) return;
    const init = !map;
    if (init) setup();
    map.invalidateSize();
    drawing.clearLayers();
    source.value = shape.source;
    $("dz").value = shape.errorM;
    $("rule").value = shape.rule;
    $("tie").value = shape.tie;
    $("percent").value = shape.percent;
    const points = shape.vertices;
    if (shape.source === "dem") points.forEach((p, i) => {
      if (!shape.vertexData?.[i]?.correction) p[2] = height(p[0], p[1]);
    });
    const data = vertexData(shape);
    shape.nextVertexId ??= Math.max(0, ...data.map(v => v.id)) + 1;
    problem = boundaryError(shape);
    panel.hidden = roof || !!problem;
    if (problem) results.clearLayers();
    if (!roof && !problem) {
      lastProfile = undefined;
      if (shape.source === "dem" && shape.pin) shape.pin[2] = height(...shape.pin);
      refresh();
    }
    vertex.replaceChildren(new Option("꼭짓점 추가", -1));
    const prompt = new Option("번호 선택", "");
    prompt.disabled = true;
    anchor.replaceChildren(prompt);
    edge.replaceChildren(new Option("지도에서 선택", ""));
    if (points.length > 1) {
      const color = problem ? "#a02020" : "#b44f0c";
      if (shape.type === "area") L.polygon(points, { color, interactive: false }).addTo(drawing);
      const count = shape.type === "area" && points.length > 2 ? points.length : points.length - 1;
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % points.length;
        edge.add(new Option(`${i + 1}번 ↔ ${j + 1}번`, i));
        const pair = [points[i], points[j]];
        L.polyline(pair, { color, interactive: false }).addTo(drawing);
        L.polyline(pair, { weight: 16, opacity: 0, bubblingMouseEvents: false }).addTo(drawing)
          .on("click", () => { edge.value = i; edge.onchange(); });
      }
    }
    points.forEach((p, i) => {
      vertex.add(new Option(`${i + 1}번 수정`, i));
      anchor.add(new Option(`${i + 1}번`, i));
      L.circleMarker(p, { radius: 6, color: "#99420d", fillColor: "#ffb04b", fillOpacity: 1,
        bubblingMouseEvents: false }).addTo(drawing).bindTooltip(`${i + 1} · ${Number.isFinite(p[2]) ? p[2] + " m" : "미확인"}`)
        .on("click", () => { vertex.value = i; elevation(); });
    });
    edge.disabled = edge.length === 1;
    if (points[selection]) vertex.value = selection;
    if (shape.pin) anchor.add(new Option("채택점", -1));
    anchor.value = shape.rule === "fixed" && (points[shape.index] || shape.pin) ? shape.index : "";
    elevation();
    showSegment(shape.segment);
    $("drawingHint").textContent = problem
      ? `${problem} 편집 중 · 저장과 계산은 마지막 유효한 설정을 유지합니다.`
      : `꼭짓점 ${points.length}개 · 꼭짓점을 선택한 뒤 지도를 누르면 옮깁니다. 선을 누르면 실제 선분 위의 위치를 정합니다.`;
    if (init) $("near").click();
  }
  const empty = type => ({ type, vertices: [], rule: "fixed", index: 0, percent: 50, tie: "left",
    source: roof ? "manual" : "dem", errorM: 0 });
  geometry.onchange = () => editGeometry(shape => {
    if (geometry.value === "point") draft = undefined;
    else if (shape) shape.type = geometry.value;
    else draft = empty(geometry.value);
  });
  $("sample").onclick = () => {
    edit(() => {
      const shape = empty("area");
      shape.rule = "highest";
      if (roof) {
        shape.source = "3dbag";
        shape.errorM = 0.2;
        shape.vertices = buildings[0].ring.map(p => [...latLon(p), p[2]]);
      } else {
        shape.vertices = [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([x, y]) => {
          const lat = center[0] + y * 0.001, lon = center[1] + x * 0.002;
          return [lat, lon, height(lat, lon)];
        });
      }
      draft = shape;
    });
    $("near").click();
  };
  $("undo").onclick = () => { draft = history.pop(); publish(); };
  $("insertVertex").onclick = () => editGeometry(shape => {
    const i = Number(edge.value);
    const mid = segmentPoint(shape, i, (i + 1) % shape.vertices.length, 0.5, height).point;
    if (shape.source === "3dbag") shape.source = "manual";
    shape.vertices.splice(i + 1, 0, mid);
    shape.vertexData.splice(i + 1, 0, { id: shape.nextVertexId++, source: shape.source, originalM: mid[2] });
  }, Number(edge.value) + 1);
  function removeVertex() {
    const i = Number(vertex.value);
    editGeometry(shape => {
      if (shape.rule === "fixed" && shape.index === i) {
        if (replacement.value === "highest") shape.rule = "highest";
        else shape.index = Number(replacement.value);
      }
      shape.vertices.splice(i, 1);
      shape.vertexData.splice(i, 1);
      if (shape.source === "3dbag") shape.source = "manual";
    }, -1);
  }
  $("deleteVertex").onclick = () => {
    const i = Number(vertex.value);
    if (draft.rule !== "fixed" || draft.index !== i) return removeVertex();
    $("deleteTitle").textContent = `${i + 1}번은 고정점입니다. 삭제하려면 다른 점을 고르거나 고정을 해제하세요.`;
    replacement.replaceChildren(new Option("선택하세요", ""), new Option("고정 해제 · 보이는 최고점", "highest"));
    draft.vertices.forEach((_, j) => {
      if (j !== i) replacement.add(new Option(`${j + 1}번 고정`, j));
    });
    $("confirmDelete").disabled = true;
    dialog.showModal();
  };
  replacement.onchange = () => { $("confirmDelete").disabled = !replacement.value; };
  $("cancelDelete").onclick = () => dialog.close();
  $("confirmDelete").onclick = () => { dialog.close(); removeVertex(); };
  vertex.onchange = elevation;
  z.onchange = () => {
    if (vertex.value !== "-1") editGeometry(shape => {
      correct(shape, Number(vertex.value), {
        kind: "estimate", elevationM: Number.isFinite(z.valueAsNumber) ? z.valueAsNumber : null,
      });
    });
  };
  source.onchange = () => editGeometry(shape => {
    shape.source = source.value;
  });
  $("dz").onchange = () => edit(s => { s.errorM = Math.max(0, $("dz").valueAsNumber || 0); });
  $("rule").onchange = () => edit(s => { s.rule = $("rule").value; });
  $("tie").onchange = () => edit(s => { s.tie = $("tie").value; });
  anchor.onchange = () => edit(s => { s.index = Number(anchor.value); s.rule = "fixed"; });
  const position = n => edit(s => { s.percent = n; s.rule = "position"; });
  $("percent").onchange = e => {
    if (e.target.value && e.target.checkValidity()) position(e.target.valueAsNumber);
    else render();
  };
  for (const button of document.querySelectorAll("[data-at]")) button.onclick = () => position(+button.dataset.at);
  render();
  if (problem) delete plan.shape;
  else plan.shape = structuredClone(draft);
  function draw(frame, selected, view, currentSites) {
    if (!plan.shape || problem) return;
    results.clearLayers();
    if (!frame) return;
    sites = currentSites;
    cameraIndex = selected;
    previewHeight();
    if (!roof && lastProfile !== view) {
      lastProfile = view;
      recommend(view);
    }
    sites.forEach((site, i) => {
      const r = frame[i];
      const uncertain = !!r.anchor?.uncertain;
      const verdict = site.height.sourceAt && fujiVerdict(site, r);
      const label = (verdict ? verdict[2] : r.state) + (uncertain ? " · 높이 불확실" : "");
      const tooltip = document.createElement("span");
      tooltip.textContent = label;
      const fillColor = verdict
        ? { passed:"#00ceb9", blocked:"#73504a", building:"#284ba1", missing:"#859394", unchecked:"#d4dbdc", outside:"white" }[verdict[1]]
        : r.error !== undefined ? "#00ceb9" : r.state.endsWith("가림") ? "#73504a"
          : r.state === "자료 부족" ? "#859394" : "white";
      const marker = L.circleMarker([site.lat, site.lon], {
        radius: i === selected ? 8 : 5, color: i === selected ? "#102122" : "#16665f",
        dashArray: uncertain ? "4 2" : null,
        fillColor, fillOpacity: 1, weight: 2, bubblingMouseEvents: false,
      }).addTo(results).bindTooltip(tooltip).on("click", () => $("grid").children[i].click());
      if (verdict) marker.getElement().dataset.state = verdict[1];
      marker.getElement().setAttribute("aria-label", `촬영 표본 ${i + 1} · ${label}`);
    });
    const point = frame[selected]?.anchor?.point;
    const fixed = plan.shape.rule === "fixed" && (plan.shape.index === -1 ? plan.shape.pin : plan.shape.vertices[plan.shape.index]);
    if (point || fixed) L.circleMarker(fixed || [point.latitude, point.longitude],
      { radius: 5, color: "#362600", fillColor: "#ffdf38", fillOpacity: 1, interactive: false }).addTo(results);
  }
  draw.refreshElevation = () => {
    if (draft?.source !== "dem") return;
    render();
    if (!problem) plan.shape = structuredClone(draft);
  };
  return draw;
}
