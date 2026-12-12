import { buildings, latLon } from "./roof.js";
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

export function shapeMap(plan, sites, height, change) {
  let draft = structuredClone(plan.shape);
  let problem;
  const roof = plan.foreground === "building";
  const center = [plan.latitude, plan.longitude];
  const history = [];
  const geometry = $("geometry"), vertex = $("vertex"), source = $("source");
  const anchor = $("anchor"), z = $("z");
  const edge = $("edge"), dialog = $("pinDelete"), replacement = $("replacement");
  const panel = $("ridgeSuggestions");
  let lastProfile, terrain;
  const location = p => `${p[0].toFixed(6)}°, ${p[1].toFixed(6)}°`;
  function recommend(view) {
    const shape = draft;
    const area = shape.type === "area" && shape.source === "dem";
    const fixed = shape.rule === "fixed" && (shape.index === -1 ? shape.pin : shape.vertices[shape.index]);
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
  let map, drawing, results;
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
      edit(shape => {
        if (shape.source === "3dbag") shape.source = "manual";
        const point = [lat, lng, shape.source === "dem" ? height(lat, lng) : z.value ? z.valueAsNumber : null];
        if (index < 0) {
          shape.vertices.push(point);
          shape.vertexIds.push(shape.nextVertexId++);
        }
        else shape.vertices[index] = point;
      });
    });
  }
  function edit(fn, selection) {
    history.push(structuredClone(draft));
    fn(draft);
    publish(selection);
  }
  function publish(selection) {
    render(selection);
    if (problem) return;
    plan.shape = structuredClone(draft);
    change();
  }
  function elevation() {
    const p = draft.vertices[Number(vertex.value)];
    $("deleteVertex").disabled = !p;
    z.disabled = draft.source === "dem";
    const value = p ? p[2] : plan.elevationM;
    z.value = Number.isFinite(value) ? value : "";
  }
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
    shape.vertexIds ??= points.map((_, i) => i + 1);
    shape.nextVertexId ??= points.length + 1;
    if (shape.source === "dem") for (const p of points) p[2] = height(p[0], p[1]);
    problem = boundaryError(shape);
    panel.hidden = roof || !!problem;
    if (problem) results.clearLayers();
    if (!roof && !problem) {
      lastProfile = undefined;
      if (shape.source === "dem" && shape.pin) shape.pin[2] = height(...shape.pin);
      refresh();
    }
    vertex.replaceChildren(new Option("꼭짓점 추가", -1));
    edge.replaceChildren();
    const prompt = new Option("번호 선택", "");
    prompt.disabled = true;
    anchor.replaceChildren(prompt);
    points.forEach((p, i) => {
      vertex.add(new Option(`${i + 1}번 수정`, i));
      if (i + 1 < points.length || shape.type === "area" && points.length >= 3) {
        edge.add(new Option(`${i + 1}–${(i + 1) % points.length + 1}번`, i));
      }
      anchor.add(new Option(`${i + 1}번`, i));
      L.circleMarker(p, { radius: 6, color: "#99420d", fillColor: "#ffb04b", fillOpacity: 1,
        bubblingMouseEvents: false }).addTo(drawing).bindTooltip(`${i + 1} · ${Number.isFinite(p[2]) ? p[2] + " m" : "미확인"}`)
        .on("click", () => { vertex.value = i; elevation(); });
    });
    edge.disabled = !edge.length;
    $("insertVertex").disabled = !edge.length || points.length >= 24;
    if (points[selection]) vertex.value = selection;
    if (shape.pin) anchor.add(new Option("채택점", -1));
    anchor.value = shape.rule === "fixed" && (points[shape.index] || shape.pin) ? shape.index : "";
    elevation();
    if (points.length > 1) {
      const draw = shape.type === "area" ? L.polygon : L.polyline;
      draw(points, { color: problem ? "#a02020" : "#b44f0c", interactive: false }).addTo(drawing);
    }
    $("drawingHint").textContent = problem
      ? `${problem} 편집 중 · 저장과 계산은 마지막 유효한 설정을 유지합니다.`
      : `꼭짓점 ${points.length}개 · 꼭짓점을 선택한 뒤 지도를 누르면 옮깁니다. 정렬할 점은 아래 고정점에서 선택하세요.`;
    if (init) $("near").click();
  }
  const empty = type => ({ type, vertices: [], rule: "fixed", index: 0, percent: 50, tie: "left",
    source: roof ? "manual" : "dem", errorM: 0 });
  geometry.onchange = () => edit(shape => {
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
  $("insertVertex").onclick = () => edit(shape => {
    const i = Number(edge.value);
    const a = shape.vertices[i], b = shape.vertices[(i + 1) % shape.vertices.length];
    const mid = a.map((v, k) => Number.isFinite(v) && Number.isFinite(b[k]) ? (v + b[k]) / 2 : null);
    const fixed = shape.vertexIds[shape.index];
    if (shape.source === "3dbag") shape.source = "manual";
    shape.vertices.splice(i + 1, 0, mid);
    shape.vertexIds.splice(i + 1, 0, shape.nextVertexId++);
    if (fixed !== undefined) shape.index = shape.vertexIds.indexOf(fixed);
  }, Number(edge.value) + 1);
  function removeVertex() {
    const i = Number(vertex.value);
    edit(shape => {
      if (shape.rule === "fixed" && shape.index === i) {
        if (replacement.value === "highest") shape.rule = "highest";
        else shape.index = Number(replacement.value);
      }
      const fixed = shape.vertexIds[shape.index];
      shape.vertices.splice(i, 1);
      shape.vertexIds.splice(i, 1);
      if (fixed !== undefined) shape.index = Math.max(0, shape.vertexIds.indexOf(fixed));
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
    if (vertex.value !== "-1") edit(shape => {
      shape.source = "manual";
      shape.vertices[vertex.value][2] = Number.isFinite(z.valueAsNumber) ? z.valueAsNumber : null;
    });
  };
  source.onchange = () => edit(shape => {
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
  return (frame, selected, view) => {
    if (!plan.shape || problem) return;
    results.clearLayers();
    if (!frame) return;
    if (!roof && lastProfile !== view) {
      lastProfile = view;
      recommend(view);
    }
    sites.forEach((site, i) => {
      const r = frame[i];
      const uncertain = !!r.anchor?.uncertain;
      const label = r.state + (uncertain ? " · 높이 불확실" : "");
      const marker = L.circleMarker([site.lat, site.lon], {
        radius: i === selected ? 8 : 5, color: i === selected ? "#102122" : "#16665f",
        dashArray: uncertain ? "4 2" : null,
        fillColor: r.error !== undefined ? "#00ceb9" : r.state.endsWith("가림") ? "#73504a"
          : r.state === "자료 부족" ? "#859394" : "white",
        fillOpacity: 1, weight: 2, bubblingMouseEvents: false,
      }).addTo(results).bindTooltip(label).on("click", () => $("grid").children[i].click());
      marker.getElement().setAttribute("aria-label", `촬영 표본 ${i + 1} · ${label}`);
    });
    const point = frame[selected]?.anchor?.point;
    const fixed = plan.shape.rule === "fixed" && (plan.shape.index === -1 ? plan.shape.pin : plan.shape.vertices[plan.shape.index]);
    if (point || fixed) L.circleMarker(fixed || [point.latitude, point.longitude],
      { radius: 5, color: "#362600", fillColor: "#ffdf38", fillOpacity: 1, interactive: false }).addTo(results);
  };
}
