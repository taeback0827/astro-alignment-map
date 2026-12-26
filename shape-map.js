import { buildings, latLon } from "./roof.js";
import { viewpoint } from "./alignment.js";
import { fujiVerdict } from "./fuji-data.js";
import { segmentPoint } from "./foreground.js";
import { terrainSuggestions, outlineSuggestions } from "./ridge.js";
import { pathsOf, edgesOf, edgeFor, containsEligible, eligibleVertex, validateShape, pointPathStart } from "./regions.js";

const $ = id => document.getElementById(id);

export { validateShape as boundaryError };

function roleLabel(role) {
  return { outer: "바깥 경계", hole: "구멍", part: "분리 부분" }[role] ?? role;
}

function normalizePaths(shape) {
  if (!shape.paths) return;
  if (!shape.paths.length || (shape.paths.length === 1 && shape.paths[0].role === "outer" &&
      shape.paths[0].start === 0)) delete shape.paths;
}

function selectionValid(shape) {
  if (shape.rule === "fixed") {
    if (shape.index === -1) return !!shape.pin && containsEligible(shape, shape.pin);
    const point = shape.vertices[shape.index];
    return !!point && eligibleVertex(shape, shape.index) && containsEligible(shape, point);
  }
  if (shape.rule === "segment") {
    const segment = shape.segment;
    if (!segment || !Number.isInteger(segment.start) || !Number.isInteger(segment.end)) return false;
    const edge = edgeFor(shape, segment.start, segment.end);
    return !!edge && !edge.excluded && containsEligible(shape, segment.point);
  }
  return true;
}

// 제외 영역·변에 닿은 선택은 좌표를 버리고 명시적 재선택을 기다린다.
function invalidateSelection(shape) {
  if (!shape || selectionValid(shape)) {
    if (shape?.needsReselection) delete shape.needsReselection;
    return;
  }
  shape.rule = "fixed";
  shape.index = -1;
  delete shape.pin;
  delete shape.segment;
  shape.needsReselection = true;
}

function remapSelection(shape, before, height) {
  const newIndex = id => id === undefined ? -1 : shape.vertexData.findIndex(v => v.id === id);
  if (shape.index >= 0) {
    const previous = before.vertexData[shape.index];
    if (previous) shape.index = newIndex(previous.id);
    else if (!before.vertices.length) shape.index = 0;
    else shape.index = -1;
  }
  if (shape.rule === "segment" && shape.segment) {
    const segment = shape.segment;
    const start = newIndex(before.vertexData[segment.start]?.id);
    const end = newIndex(before.vertexData[segment.end]?.id);
    if (start >= 0 && end >= 0) {
      const edge = edgeFor(shape, start, end);
      if (edge?.excluded) {
        shape.rule = "fixed";
        shape.index = -1;
        delete shape.pin;
        delete shape.segment;
        shape.needsReselection = true;
        return;
      }
      if (edge) {
        const next = segmentPoint(shape, start, end, segment.ratio, height);
        if (containsEligible(shape, next.point)) {
          shape.segment = next;
          return;
        }
      }
      if (!edge && containsEligible(shape, segment.point)) {
        shape.rule = "fixed";
        shape.index = -1;
        shape.pin = [...segment.point];
        delete shape.segment;
        return;
      }
    }
    if (containsEligible(shape, segment.point)) {
      shape.rule = "fixed";
      shape.index = -1;
      shape.pin = [...segment.point];
      delete shape.segment;
    }
  }
}

// 꼭짓점 id를 기준으로 제외한 변을 옮기고, 변을 나눈 경우 나뉜 조각도 제외한다.
function remapExcluded(before, shape, split) {
  const oldEdges = edgesOf(before).filter(edge => edge.excluded);
  if (!oldEdges.length) {
    delete shape.excludedEdges;
    return;
  }
  const newIndex = id => shape.vertexData.findIndex(v => v.id === id);
  const newEdges = edgesOf(shape);
  const result = new Set();
  if (split) {
    const byStart = new Map(newEdges.map(edge => [edge.start, edge]));
    for (const edge of oldEdges) {
      const a = newIndex(before.vertexData[edge.start]?.id);
      const b = newIndex(before.vertexData[edge.end]?.id);
      if (a < 0 || b < 0) continue;
      let current = a;
      for (let step = 0; step < newEdges.length; step++) {
        const next = byStart.get(current);
        if (!next) break;
        result.add(next.start);
        if (next.end === b) break;
        current = next.end;
      }
    }
  } else {
    const gone = before.vertexData.findIndex(v => newIndex(v.id) < 0);
    const missing = before.vertexData.filter(v => newIndex(v.id) < 0).length;
    let merge;
    if (missing === 1) {
      const path = pathsOf(before).find(p => gone >= p.start && gone < p.end);
      if (path && (before.type === "area" || (gone > path.start && gone < path.end - 1))) {
        const count = path.end - path.start, offset = gone - path.start;
        if (!(before.type === "area" && count < 3)) {
          const prev = path.start + ((offset - 1 + count) % count);
          const next = path.start + ((offset + 1) % count);
          const a = newIndex(before.vertexData[prev].id), b = newIndex(before.vertexData[next].id);
          if (a >= 0 && b >= 0) merge = { a, b };
        }
      }
    }
    for (const edge of oldEdges) {
      const a = newIndex(before.vertexData[edge.start]?.id);
      const b = newIndex(before.vertexData[edge.end]?.id);
      if (a >= 0 && b >= 0) {
        if (newEdges.some(e => e.start === a && e.end === b)) result.add(a);
      } else if (merge && (edge.start === gone || edge.end === gone) &&
          newEdges.some(e => e.start === merge.a && e.end === merge.b)) {
        result.add(merge.a);
      }
    }
  }
  if (result.size) shape.excludedEdges = [...result].sort((a, b) => a - b);
  else delete shape.excludedEdges;
}

function insertVertexAt(shape, before, pos, point, data, height) {
  shape.vertices.splice(pos, 0, point);
  shape.vertexData.splice(pos, 0, data);
  if (shape.paths) for (const path of shape.paths) if (path.start >= pos) path.start++;
  remapExcluded(before, shape, true);
}

function deleteVertexAt(shape, before, pos, height) {
  shape.vertices.splice(pos, 1);
  shape.vertexData.splice(pos, 1);
  if (shape.paths) {
    for (const path of shape.paths) if (path.start > pos) path.start--;
    const next = [];
    for (let i = 0; i < shape.paths.length; i++) {
      const end = shape.paths[i + 1]?.start ?? shape.vertices.length;
      if (end > shape.paths[i].start) next.push(shape.paths[i]);
    }
    shape.paths = next;
    normalizePaths(shape);
  }
  remapExcluded(before, shape, false);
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
  // 구형 기기 저장본은 경계와 선택 비율만 있을 수 있다. 편집 초안에만
  // 기본값을 채워 새 경계를 추가해도 파일과 기기에서 같은 규칙으로 읽는다.
  if (draft) {
    draft.source ??= "manual";
    draft.index ??= draft.pin ? -1 : 0;
    draft.tie ??= "left";
    draft.percent ??= 50;
    draft.errorM ??= 0;
  }
  let problem;
  const roof = plan.foreground === "building";
  const center = [plan.latitude, plan.longitude];
  const history = [];
  // 아직 닫히지 않은 구멍에서도 편집을 시작할 때의 자유 고정점을 기억한다.
  let protectedPin = interiorPin(draft);
  const geometry = $("geometry"), vertex = $("vertex"), source = $("source");
  const pathSelect = $("pathSelect");
  const anchor = $("anchor"), z = $("z");
  const dialog = $("pinDelete"), replacement = $("replacement");
  const datum = roof ? "NAP" : "국토지리원";
  const reference = $("reference"), measured = $("measured"), accuracy = $("accuracy");
  const metres = value => Number.isFinite(value) ? `${Number(value.toFixed(4))} m` : "미확인";
  let cameraIndex;
  const edge = $("edge"), along = $("along"), unit = $("alongUnit");
  let map, drawing, results, preview, segmentDraft, lengthM;
  let pendingPathRole, selectedEdge, pinPick = false;
  let activePathIndex = draft ? Math.max(0, pathsOf(draft).findIndex(path => {
    const index = draft.segment?.start ?? draft.index;
    return index >= path.start && index < path.end;
  })) : 0;
  const panel = $("ridgeSuggestions");
  let lastProfile, terrain;
  const location = p => `${p[0].toFixed(6)}°, ${p[1].toFixed(6)}°`;
  function recommend(view) {
    const shape = draft;
    const area = shape.type === "area" && shape.source === "dem";
    const fixed = shape.needsReselection ? undefined : shape.rule === "segment" ? shape.segment.point :
      shape.rule === "fixed" && (shape.index === -1 ? shape.pin : shape.vertices[shape.index]);
    const state = view ? view.anchors[0].foreground : "촬영지 미선택";
    $("pinState").textContent = shape.needsReselection
      ? "이전 기준점이 제외 영역에 닿았습니다. 후보 번호를 채택하거나 지도에서 고정점을 다시 선택하세요."
      : fixed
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
          s.index = s.vertices.findIndex((p, i) => eligibleVertex(s, i) && p.every((v, j) => v === point[j]));
          if (s.index === -1) s.pin = [...point];
          else delete s.pin;
          delete s.segment;
          delete s.needsReselection;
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
      if (map.distance(center, [lat, lng]) > (roof ? 400 : 2500)) {
        $("drawingHint").textContent = `기준점에서 ${roof ? 400 : 2500} m 이내, 최대 24개까지 선택하세요.`;
        return;
      }
      if (pinPick) {
        const source = draft.source === "dem" ? "dem" : "manual";
        const value = source === "dem" ? height(lat, lng) : z.valueAsNumber;
        const candidate = [lat, lng, Number.isFinite(value) ? value : null];
        // 제외 영역(구멍 안쪽·제외한 변)은 꼭짓점으로 스냅하기 전에 거부한다.
        if (!containsEligible(draft, candidate)) {
          $("drawingHint").textContent = "구멍 안쪽이나 제외한 변 위는 고정점으로 선택할 수 없습니다. 다른 위치를 누르세요.";
          return;
        }
        let snap = -1, nearest = Infinity;
        const clicked = map.latLngToContainerPoint([lat, lng]);
        draft.vertices.forEach((point, i) => {
          if (!eligibleVertex(draft, i) || !containsEligible(draft, point)) return;
          const pixels = clicked.distanceTo(map.latLngToContainerPoint([point[0], point[1]]));
          if (pixels <= 12 && pixels < nearest) { nearest = pixels; snap = i; }
        });
        pinPick = false;
        edit(shape => {
          shape.rule = "fixed";
          if (snap >= 0) {
            shape.index = snap;
            delete shape.pin;
          } else {
            shape.index = -1;
            shape.pin = candidate;
          }
          delete shape.segment;
          delete shape.needsReselection;
        });
        return;
      }
      if ((index < 0 || pendingPathRole) && draft.vertices.length >= 24) {
        $("drawingHint").textContent = `기준점에서 ${roof ? 400 : 2500} m 이내, 최대 24개까지 선택하세요.`;
        return;
      }
      editGeometry((shape, before) => {
        const data = vertexData(shape);
        if (shape.source === "3dbag") shape.source = "manual";
        const source = shape.source === "dem" ? "dem" : "manual";
        const value = source === "dem" ? height(lat, lng) : z.valueAsNumber;
        const originalM = Number.isFinite(value) ? value : null;
        if (pendingPathRole) {
          const role = pendingPathRole;
          if (!shape.paths) shape.paths = pathsOf(shape).map(path => ({ start: path.start, role: path.role }));
          // 첫 영역에 나중에 구멍을 그려도 뒤의 분리 영역에 붙이지 않는다.
          let next = role === "part" ? shape.paths.length : activePathIndex + 1;
          while (shape.paths[next]?.role === "hole") next++;
          const pos = shape.paths[next]?.start ?? shape.vertices.length;
          shape.vertices.splice(pos, 0, [lat, lng, originalM]);
          shape.vertexData.splice(pos, 0, { id: shape.nextVertexId++, source, originalM });
          for (const path of shape.paths.slice(next)) path.start++;
          shape.paths.splice(next, 0, { start: pos, role });
          remapExcluded(before, shape, true);
          activePathIndex = next;
          selectedEdge = undefined;
          pendingPathRole = null;
          return;
        }
        if (index < 0) {
          const paths = pathsOf(shape);
          const path = paths[activePathIndex] ?? paths.at(-1);
          const pos = path ? path.end : shape.vertices.length;
          insertVertexAt(shape, before, pos, [lat, lng, originalM],
            { id: shape.nextVertexId++, source, originalM }, height);
          return;
        }
        data[index] = { id: data[index]?.id ?? shape.nextVertexId++, source, originalM };
        shape.vertices[index] = [lat, lng, originalM];
      });
    });
  }
  function edit(fn, selection) {
    const before = structuredClone(draft);
    history.push({ before, protectedPin, activePathIndex });
    fn(draft, before);
    if (draft && draft.rule !== "segment") delete draft.segment;
    if (draft && !draft.vertices.length && draft.rule === "fixed" && !draft.pin) {
      draft.index = 0;
      delete draft.needsReselection;
    }
    // 미완성 경계에서는 원래 선택을 보존하고, 확정 가능한 편집마다 자격을 다시 검사한다.
    if (draft && !validateShape(draft)) {
      if (protectedPin && draft.rule === "fixed" && draft.index === -1 &&
          draft.pin?.[0] === protectedPin[0] && draft.pin[1] === protectedPin[1] && onInnerEave(draft, draft.pin))
        delete draft.pin;
      invalidateSelection(draft);
    }
    publish(selection);
  }
  function publish(selection) {
    render(selection);
    if (problem) return;
    protectedPin = interiorPin(draft);
    plan.shape = structuredClone(draft);
    change();
  }
  function onInnerEave(shape, point) {
    const start = pointPathStart(shape, point);
    return shape.paths?.some(path => path.role === "hole" && path.start === start);
  }
  function interiorPin(shape) {
    if (shape?.rule !== "fixed" || shape.index !== -1 || !shape.pin || onInnerEave(shape, shape.pin))
      return;
    return shape.pin.slice(0, 2);
  }
  function editGeometry(fn, selection) {
    edit((shape, before) => {
      fn(shape, before);
      if (shape && shape !== draft) return;
      if (shape) remapSelection(shape, before, height);
    }, selection);
  }
  function showSegment(segment) {
    segmentDraft = segment;
    $("insertVertex").disabled = !segment || draft.vertices.length >= 24;
    $("segmentEditor").hidden = $("reverseEdge").hidden = !segment;
    updateToggleEdge();
    if (!segment) {
      preview.clearLayers();
      return;
    }
    const { start, end, ratio } = segment;
    const points = draft.vertices;
    const actual = edgeFor(draft, start, end);
    if (actual) edge.value = String(actual.start);
    lengthM = map.distance(points[start], points[end]);
    unit.options[1].disabled = !lengthM;
    if (!lengthM) unit.value = "percent";
    along.max = unit.value === "meters" ? lengthM : 100;
    along.value = ratio === 1 ? along.max : +((ratio * Number(along.max)).toFixed(6));
    paintSegment();
  }
  function updateToggleEdge() {
    const start = edge.value === "" ? undefined : Number(edge.value);
    const selected = start === undefined ? undefined : edgesOf(draft).find(item => item.start === start);
    $("toggleEdge").disabled = !selected;
    $("toggleEdge").textContent = selected?.excluded ? "선택한 변 제외 해제" : "선택한 변 제외";
    $("toggleEdge").setAttribute("aria-pressed", String(!!selected?.excluded));
  }
  function paintSegment() {
    preview.clearLayers();
    const { start, end, ratio, point, source } = segmentDraft;
    const points = draft.vertices;
    const actual = edgeFor(draft, start, end);
    const excluded = !!actual?.excluded;
    const color = excluded ? "#5c6f8e" : "#005e59";
    L.polyline([points[start], points[end]], { color, weight: 5, dashArray: excluded ? "7 5" : null, interactive: false }).addTo(preview);
    for (const i of [start, end]) {
      L.circleMarker(points[i], { radius: 7, color, fillOpacity: 1, interactive: false })
        .addTo(preview).bindTooltip(`${i === start ? "시작" : "끝"} ${i + 1}`, { permanent: true, direction: i === start ? "top" : "bottom" });
    }
    const valid = along.validity.valid;
    $("fixSegment").disabled = !valid || excluded;
    const status = $("segmentPreview");
    if (!valid) {
      status.textContent = `0부터 ${+Number(along.max).toFixed(6)} 사이의 값을 입력하세요.`;
      return;
    }
    L.circleMarker(point, { radius: 6, color: "#362600", fillColor: excluded ? "#a9b8c9" : "#ffdf38", fillOpacity: 1, interactive: false }).addTo(preview);
    const label = source === "dem" ? "국토지리원 DEM" : `${source === "3dbag" ? "3DBAG" : "직접 입력"} 양 끝 보간`;
    const z = Number.isFinite(point[2]) ? `${+point[2].toFixed(3)} m` : "미확인";
    status.textContent = `${segmentDraft === draft.segment ? "고정" : "미리보기"} · ${start + 1}번 → ${end + 1}번 · ` +
      `${(lengthM * ratio).toFixed(2)} / ${lengthM.toFixed(2)} m (${+(ratio * 100).toFixed(5)}%) · ` +
      `${point[0].toFixed(7)}°, ${point[1].toFixed(7)}° · 해발 ${z} · ${label}` +
      (excluded ? " · 제외한 변(기준점으로 고정 불가)" : "");
  }
  edge.onchange = () => {
    if (edge.value === "") {
      selectedEdge = undefined;
      showSegment(draft.segment);
      return;
    }
    const start = Number(edge.value);
    selectedEdge = start;
    const actual = edgesOf(draft).find(item => item.start === start);
    if (!actual || actual.start === actual.end) {
      showSegment(draft.segment);
      return;
    }
    showSegment(segmentPoint(draft, actual.start, actual.end, 0.5, height));
  };
  $("toggleEdge").onclick = () => {
    const start = Number(edge.value);
    const actual = edgesOf(draft).find(item => item.start === start);
    if (!actual) return;
    selectedEdge = start;
    edit(shape => {
      const set = new Set(shape.excludedEdges ?? []);
      if (set.has(start)) set.delete(start);
      else set.add(start);
      if (set.size) shape.excludedEdges = [...set].sort((a, b) => a - b);
      else delete shape.excludedEdges;
    });
  };
  $("reverseEdge").onclick = () => showSegment({ ...segmentDraft, start: segmentDraft.end, end: segmentDraft.start, ratio: 1 - segmentDraft.ratio });
  unit.onchange = () => showSegment(segmentDraft);
  along.oninput = () => {
    if (along.validity.valid) segmentDraft = segmentPoint(draft, segmentDraft.start, segmentDraft.end, along.valueAsNumber / Number(along.max), height);
    paintSegment();
  };
  $("fixSegment").onclick = () => edit(shape => {
    pinPick = false;
    shape.segment = segmentDraft;
    shape.rule = "segment";
    delete shape.pin;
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
    const i = Number(vertex.value);
    if (!(i >= 0)) return;
    const [lat, lon] = draft.vertices[i];
    selectedEdge = undefined;
    editGeometry((shape, before) => {
      vertexData(shape);
      insertVertexAt(shape, before, i + 1, [lat, lon, null],
        { id: shape.nextVertexId++, source: "manual", originalM: null }, height);
    }, i + 1);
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
    problem = validateShape(shape);
    panel.hidden = roof || !!problem;
    if (problem) results.clearLayers();
    if (!roof && !problem) {
      lastProfile = undefined;
      if (shape.source === "dem" && shape.pin) shape.pin[2] = height(...shape.pin);
      refresh();
    }
    const paths = pathsOf(shape);
    activePathIndex = paths.length ? Math.min(Math.max(0, activePathIndex), paths.length - 1) : 0;
    const activePath = paths[activePathIndex];
    pathSelect.replaceChildren();
    if (paths.length) {
      const counts = { outer: 0, hole: 0, part: 0 };
      paths.forEach((path, i) => {
        counts[path.role]++;
        const label = `${roleLabel(path.role)} ${counts[path.role]} · ${path.start + 1}–${path.end}번`;
        pathSelect.add(new Option(label, i));
      });
      pathSelect.value = String(activePathIndex);
      pathSelect.disabled = false;
    } else {
      pathSelect.add(new Option("바깥 경계 (새로 그림)", 0));
      pathSelect.disabled = true;
    }
    const canAddPath = !problem && shape.vertices.length + (shape.type === "area" ? 3 : 2) <= 24;
    $("addHole").disabled = !canAddPath || shape.type !== "area";
    $("addPart").disabled = !canAddPath;
    $("addHole").setAttribute("aria-pressed", String(pendingPathRole === "hole"));
    $("addPart").setAttribute("aria-pressed", String(pendingPathRole === "part"));
    $("removePath").disabled = !activePath || activePath.role === "outer";
    $("removePath").textContent = activePath?.role === "part" && paths[activePathIndex + 1]?.role === "hole"
      ? "부분과 소속 구멍 삭제" : "선택 경로 삭제";
    $("pathState").textContent = pendingPathRole
      ? `${roleLabel(pendingPathRole)}의 첫 꼭짓점을 지도에서 누르세요.`
      : activePath
      ? `${roleLabel(activePath.role)} · 꼭짓점 ${activePath.end - activePath.start}개` +
        (shape.excludedEdges?.length ? ` · 제외한 변 ${shape.excludedEdges.length}개` : "") +
        (shape.needsReselection ? " · 기준점 다시 선택 필요" : "")
      : "지도를 눌러 첫 꼭짓점을 지정하세요.";
    vertex.replaceChildren(new Option("꼭짓점 추가", -1));
    const prompt = new Option("번호 선택", "");
    prompt.disabled = true;
    anchor.replaceChildren(prompt);
    edge.replaceChildren(new Option("지도에서 선택", ""));
    const allEdges = edgesOf(shape).filter(item => item.start !== item.end);
    const activeEdges = activePath
      ? allEdges.filter(item => item.start >= activePath.start && item.start < activePath.end) : [];
    const pathColor = role => problem ? "#a02020" : role === "hole" ? "#6d3a9c" : "#b44f0c";
    for (const [pathIndex, path] of paths.entries()) {
      const ring = points.slice(path.start, path.end);
      if (!ring.length) continue;
      if (shape.type === "area" && path.role !== "hole" && ring.length >= 3) {
        const rings = [ring];
        for (let j = pathIndex + 1; paths[j]?.role === "hole"; j++) {
          const hole = points.slice(paths[j].start, paths[j].end);
          if (hole.length >= 3) rings.push(hole);
        }
        L.polygon(rings, { color: pathColor(path.role), weight: 1, opacity: 0.6,
          fillOpacity: 0.06, interactive: false }).addTo(drawing);
      }
      const pathEdges = allEdges.filter(item => item.start >= path.start && item.start < path.end);
      for (const item of pathEdges) {
        const pair = [points[item.start], points[item.end]];
        const color = item.excluded ? "#5c6f8e" : pathColor(path.role);
        L.polyline(pair, { color, weight: item.excluded ? 3 : 2,
          dashArray: item.excluded ? "7 5" : path.role === "hole" ? "4 4" : null,
          interactive: false }).addTo(drawing);
        L.polyline(pair, { weight: 16, opacity: 0, bubblingMouseEvents: false }).addTo(drawing)
          .on("click", () => {
            activePathIndex = pathIndex;
            selectedEdge = item.start;
            pendingPathRole = undefined;
            render();
            if ([...edge.options].some(option => option.value === String(item.start))) {
              edge.value = String(item.start);
              edge.onchange();
            }
          });
      }
    }
    for (const item of activeEdges) {
      const label = `${item.start + 1}번 ↔ ${item.end + 1}번` + (item.excluded ? " · 제외" : "");
      edge.add(new Option(label, item.start));
    }
    points.forEach((p, i) => {
      vertex.add(new Option(`${i + 1}번 수정`, i));
      const eligible = eligibleVertex(shape, i) && containsEligible(shape, p);
      const option = new Option(`${i + 1}번` + (eligible ? "" : " · 선택 불가"), i);
      option.disabled = !eligible;
      anchor.add(option);
      const pathIndex = paths.findIndex(path => i >= path.start && i < path.end);
      L.circleMarker(p, { radius: 6, color: "#99420d", fillColor: "#ffb04b", fillOpacity: 1,
        bubblingMouseEvents: false }).addTo(drawing).bindTooltip(`${i + 1} · ${Number.isFinite(p[2]) ? p[2] + " m" : "미확인"}`)
        .on("click", () => {
          if (pathIndex >= 0) activePathIndex = pathIndex;
          if (pinPick && eligible) {
            pinPick = false;
            edit(s => {
              s.rule = "fixed";
              s.index = i;
              delete s.pin;
            }, i);
          } else render(i);
        });
    });
    edge.disabled = edge.length === 1;
    if (points[selection]) vertex.value = selection;
    if (shape.pin) anchor.add(new Option("채택점", -1));
    const fixedAnchor = shape.rule === "fixed" && !shape.needsReselection &&
      ((shape.index === -1 && shape.pin) || points[shape.index]);
    anchor.value = fixedAnchor ? shape.index : "";
    elevation();
    const fixedSegment = shape.rule === "segment" ? shape.segment : undefined;
    const fixedEdge = fixedSegment ? edgeFor(shape, fixedSegment.start, fixedSegment.end) : undefined;
    if (fixedEdge && activeEdges.some(item => item.start === fixedEdge.start)) {
      selectedEdge = fixedEdge.start;
      edge.value = String(fixedEdge.start);
      showSegment(fixedSegment);
    } else if (selectedEdge !== undefined && activeEdges.some(item => item.start === selectedEdge)) {
      edge.value = String(selectedEdge);
      const item = allEdges.find(entry => entry.start === selectedEdge);
      showSegment(segmentPoint(shape, item.start, item.end, 0.5, height));
    } else {
      selectedEdge = undefined;
      showSegment(undefined);
    }
    $("pickPin").setAttribute("aria-pressed", String(pinPick));
    $("selectionState").textContent = shape.needsReselection
      ? "이전 기준점이 제외 영역이나 제외한 변에 닿았습니다. 고정점 목록·지도 고정점 선택·후보 채택으로 다시 선택하세요."
      : shape.rule === "fixed" && shape.index === -1 && !shape.pin
      ? "고정점을 지도에서 선택하거나 아래 고정점 목록에서 고르세요."
      : shape.rule === "segment"
      ? "실제 선분 위치를 기준점으로 고정했습니다. 제외한 변은 기준점으로 고정할 수 없습니다."
      : "";
    $("drawingHint").textContent = problem
      ? `${problem} 편집 중 · 저장과 계산은 마지막 유효한 설정을 유지합니다.`
      : `꼭짓점 ${points.length}개 · 활성 경로에 지도를 눌러 꼭짓점을 추가합니다. 꼭짓점을 선택한 뒤 지도를 누르면 옮깁니다.`;
    if (init) $("near").click();
  }
  function startPath(role) {
    if (!draft || draft.type === "point") return;
    if (role === "hole" && draft.type !== "area") return;
    if (pendingPathRole === role) {
      pendingPathRole = undefined;
      render();
      return;
    }
    if (problem || draft.vertices.length >= 24) {
      $("drawingHint").textContent = problem ? "현재 경계를 먼저 유효하게 만든 뒤 새 경로를 추가하세요."
        : "꼭짓점은 24개까지 지정할 수 있습니다.";
      return;
    }
    pinPick = false;
    pendingPathRole = role;
    selectedEdge = undefined;
    render(-1);
  }
  $("addHole").onclick = () => startPath("hole");
  $("addPart").onclick = () => startPath("part");
  pathSelect.onchange = () => {
    pinPick = false;
    activePathIndex = Number(pathSelect.value) || 0;
    pendingPathRole = undefined;
    selectedEdge = undefined;
    render(-1);
  };
  $("removePath").onclick = () => {
    const paths = pathsOf(draft);
    const path = paths[activePathIndex];
    if (!path || path.role === "outer") return;
    selectedEdge = undefined;
    pendingPathRole = undefined;
    editGeometry((shape, before) => {
      const current = pathsOf(shape);
      const index = current.findIndex(item => item.start === path.start && item.role === path.role);
      if (index < 0) return;
      const item = current[index];
      if (shape.rule === "segment" && shape.segment &&
          shape.segment.start >= item.start && shape.segment.start < item.end) {
        shape.rule = "fixed";
        shape.index = -1;
        delete shape.pin;
        delete shape.segment;
      }
      let after = index + 1;
      if (item.role === "part") while (current[after]?.role === "hole") after++;
      const count = (current[after]?.start ?? shape.vertices.length) - item.start;
      shape.vertices.splice(item.start, count);
      shape.vertexData.splice(item.start, count);
      if (shape.paths) {
        shape.paths.splice(index, after - index);
        for (const entry of shape.paths) if (entry.start > item.start) entry.start -= count;
        normalizePaths(shape);
      }
      remapExcluded(before, shape, false);
      activePathIndex = Math.max(0, index - 1);
    }, -1);
  };
  $("pickPin").onclick = () => {
    pendingPathRole = undefined;
    pinPick = !pinPick;
    render(-1);
    $("pickPin").setAttribute("aria-pressed", String(pinPick));
    $("drawingHint").textContent = pinPick
      ? "지도를 눌러 고정점을 지정하세요. 구멍 안쪽과 제외한 변은 거부합니다."
      : "꼭짓점을 선택한 뒤 지도를 누르면 옮깁니다.";
  };
  const empty = type => ({ type, vertices: [], rule: "fixed", index: 0, percent: 50, tie: "left",
    source: roof ? "manual" : "dem", errorM: 0 });
  geometry.onchange = () => {
    if (geometry.value === "line" && draft?.paths?.some(path => path.role === "hole")) {
      geometry.value = draft.type;
      $("drawingHint").textContent = "구멍을 먼저 삭제한 뒤 선으로 바꾸세요.";
      return;
    }
    pinPick = false;
    pendingPathRole = undefined;
    selectedEdge = undefined;
    activePathIndex = 0;
    editGeometry(shape => {
      if (geometry.value === "point") draft = undefined;
      else if (shape) {
        shape.type = geometry.value;
        const edges = edgesOf(shape);
        if (shape.excludedEdges) shape.excludedEdges = edges.filter(e => e.excluded).map(e => e.start);
      } else draft = empty(geometry.value);
    });
  };
  $("sample").onclick = () => {
    pinPick = false;
    pendingPathRole = undefined;
    selectedEdge = undefined;
    activePathIndex = 0;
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
  $("undo").onclick = () => {
    pinPick = false;
    pendingPathRole = undefined;
    selectedEdge = undefined;
    ({ before: draft, protectedPin, activePathIndex } = history.pop());
    publish();
  };
  $("insertVertex").onclick = () => {
    const start = Number(edge.value);
    const actual = edgesOf(draft).find(item => item.start === start);
    if (!actual || actual.start === actual.end) return;
    selectedEdge = undefined;
    editGeometry((shape, before) => {
      const mid = segmentPoint(shape, actual.start, actual.end, 0.5, height).point;
      if (shape.source === "3dbag") shape.source = "manual";
      vertexData(shape);
      insertVertexAt(shape, before, actual.start + 1, mid,
        { id: shape.nextVertexId++, source: shape.source, originalM: mid[2] }, height);
    }, actual.start + 1);
  };
  function removeVertex() {
    const i = Number(vertex.value);
    selectedEdge = undefined;
    editGeometry((shape, before) => {
      if (shape.rule === "fixed" && shape.index === i) {
        if (replacement.value === "highest") {
          shape.rule = "highest";
          delete shape.pin;
        } else {
          shape.index = Number(replacement.value);
          delete shape.pin;
        }
      }
      if (shape.source === "3dbag") shape.source = "manual";
      deleteVertexAt(shape, before, i, height);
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
  $("rule").onchange = () => {
    selectedEdge = undefined;
    edit(s => { s.rule = $("rule").value; });
  };
  $("tie").onchange = () => edit(s => { s.tie = $("tie").value; });
  anchor.onchange = () => {
    if (anchor.value === "") return;
    const index = Number(anchor.value);
    if (index >= 0 && (!eligibleVertex(draft, index) || !containsEligible(draft, draft.vertices[index]))) {
      $("selectionState").textContent = "제외 영역이나 제외한 변에 닿은 꼭짓점은 고정점으로 선택할 수 없습니다.";
      render();
      return;
    }
    selectedEdge = undefined;
    edit(s => {
      s.rule = "fixed";
      s.index = index;
      if (index !== -1) delete s.pin;
      delete s.segment;
      delete s.needsReselection;
    });
  };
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
      const name = `촬영 표본 ${i + 1} · ${label}` + (selected === i ? " · 고정" : "");
      tooltip.textContent = name;
      const fillColor = verdict
        ? { passed:"#00ceb9", partial:"#a5e3da", blocked:"#73504a", building:"#284ba1", missing:"#859394", unchecked:"#d4dbdc", outside:"white" }[verdict[1]]
        : r.error !== undefined ? r.far ? "#a5e3da" : "#00ceb9" : r.state.endsWith("가림") ? "#73504a"
          : r.state === "자료 부족" ? "#859394" : "white";
      const marker = L.circleMarker([site.lat, site.lon], {
        radius: i === selected ? 8 : 5, color: i === selected ? "#102122" : "#16665f",
        dashArray: uncertain ? "4 2" : null,
        fillColor, fillOpacity: 1, weight: 2, bubblingMouseEvents: false,
      }).addTo(results).bindTooltip(tooltip).on("click", () => $("grid").children[i].click());
      if (verdict) marker.getElement().dataset.state = verdict[1];
      const icon = marker.getElement();
      icon.setAttribute("role", "img");
      icon.setAttribute("aria-label", name);
      icon.setAttribute("aria-current", String(i === selected));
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
