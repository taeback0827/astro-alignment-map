import { buildings, latLon } from "./roof.js";
import { segmentPoint } from "./foreground.js";

const $ = id => document.getElementById(id);

export function shapeMap(plan, sites, height, change) {
  const roof = plan.foreground === "building";
  const center = [plan.latitude, plan.longitude];
  const history = [];
  const geometry = $("geometry"), vertex = $("vertex"), source = $("source");
  const anchor = $("anchor"), z = $("z");
  const edge = $("edge"), along = $("along"), unit = $("alongUnit");
  let map, drawing, results, preview, draft, lengthM;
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
      const points = plan.shape.vertices;
      if (points.length > 1) map.fitBounds(points, { padding: [32, 32], animate: false });
      else map.setView(center, roof ? 18 : 15);
    };
    $("all").onclick = () => map.fitBounds([center, ...plan.shape.vertices, ...sites.map(s => [s.lat, s.lon])],
      { padding: [16, 16], animate: false });
    map.on("click", ({ latlng: { lat, lng } }) => {
      const index = Number(vertex.value);
      if (map.distance(center, [lat, lng]) > (roof ? 400 : 2500) ||
          (index < 0 && plan.shape.vertices.length >= 24)) {
        $("drawingHint").textContent = `기준점에서 ${roof ? 400 : 2500} m 이내, 최대 24개까지 선택하세요.`;
        return;
      }
      editGeometry(shape => {
        if (shape.source === "3dbag") shape.source = "manual";
        const point = [lat, lng, shape.source === "dem" ? height(lat, lng) : z.valueAsNumber];
        if (index < 0) shape.vertices.push(point);
        else shape.vertices[index] = point;
      });
    });
  }
  function edit(fn) {
    history.push(structuredClone(plan.shape));
    fn(plan.shape);
    if (plan.shape && plan.shape.rule !== "segment") delete plan.shape.segment;
    render();
    change();
  }
  function editGeometry(fn) {
    edit(shape => {
      fn(shape);
      if (plan.shape?.rule !== "segment") return;
      const { start, end, ratio } = shape.segment;
      if (shape.type === "line" && Math.abs(start - end) !== 1) {
        shape.rule = "fixed";
        shape.index = start;
      } else {
        shape.segment = segmentPoint(shape, start, end, ratio, height);
      }
    });
  }
  function showSegment(segment) {
    draft = segment;
    $("segmentEditor").hidden = $("reverseEdge").hidden = !segment;
    if (!segment) {
      preview.clearLayers();
      edge.value = "";
      return;
    }
    const { start, end, ratio } = segment;
    const points = plan.shape.vertices;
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
    const { start, end, ratio, point, source } = draft;
    const points = plan.shape.vertices;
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
    status.textContent = `${draft === plan.shape.segment ? "고정" : "미리보기"} · ${start + 1}번 → ${end + 1}번 · ` +
      `${(lengthM * ratio).toFixed(2)} / ${lengthM.toFixed(2)} m (${+(ratio * 100).toFixed(5)}%) · ` +
      `${point[0].toFixed(7)}°, ${point[1].toFixed(7)}° · 해발 ${z} · ${label}`;
  }
  edge.onchange = () => {
    const start = Number(edge.value);
    showSegment(edge.value === "" ? plan.shape.segment :
      segmentPoint(plan.shape, start, (start + 1) % plan.shape.vertices.length, 0.5, height));
  };
  $("reverseEdge").onclick = () => showSegment({ ...draft, start: draft.end, end: draft.start, ratio: 1 - draft.ratio });
  unit.onchange = () => showSegment(draft);
  along.oninput = () => {
    if (along.validity.valid) draft = segmentPoint(plan.shape, draft.start, draft.end, along.valueAsNumber / Number(along.max), height);
    paintSegment();
  };
  $("fixSegment").onclick = () => edit(shape => {
    shape.segment = draft;
    shape.rule = "segment";
  });
  function elevation() {
    const p = plan.shape.vertices[Number(vertex.value)];
    z.disabled = plan.shape.source === "dem";
    const value = p ? p[2] : plan.elevationM;
    z.value = Number.isFinite(value) ? value : "";
  }
  function render() {
    const shape = plan.shape;
    $("undo").disabled = !history.length;
    geometry.value = shape?.type ?? "point";
    $("drawing").hidden = $("outline").hidden = !shape;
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
    const old = vertex.value;
    if (shape.source === "dem") for (const p of points) p[2] = height(p[0], p[1]);
    vertex.replaceChildren(new Option("꼭짓점 추가", -1));
    const prompt = new Option("번호 선택", "");
    prompt.disabled = true;
    anchor.replaceChildren(prompt);
    edge.replaceChildren(new Option("지도에서 선택", ""));
    if (points.length > 1) {
      if (shape.type === "area") L.polygon(points, { color: "#b44f0c", interactive: false }).addTo(drawing);
      const count = shape.type === "area" && points.length > 2 ? points.length : points.length - 1;
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % points.length;
        edge.add(new Option(`${i + 1}번 ↔ ${j + 1}번`, i));
        const pair = [points[i], points[j]];
        L.polyline(pair, { color: "#b44f0c", interactive: false }).addTo(drawing);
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
    if (points[old]) vertex.value = old;
    anchor.value = shape.rule === "fixed" && points[shape.index] ? shape.index : "";
    elevation();
    showSegment(shape.segment);
    const minimum = shape.type === "area" ? 3 : 2;
    $("drawingHint").textContent = points.length < minimum
      ? `지도를 눌러 꼭짓점을 ${minimum - points.length}개 더 지정하세요.`
      : `꼭짓점 ${points.length}개 · 꼭짓점을 선택한 뒤 지도를 누르면 옮깁니다. 선을 누르면 실제 선분 위의 위치를 정합니다.`;
    if (init) $("near").click();
  }
  const empty = type => ({ type, vertices: [], rule: "fixed", index: 0, percent: 50, tie: "left",
    source: roof ? "manual" : "dem", errorM: 0 });
  geometry.onchange = () => editGeometry(shape => {
    if (geometry.value === "point") delete plan.shape;
    else if (shape) shape.type = geometry.value;
    else plan.shape = empty(geometry.value);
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
      plan.shape = shape;
    });
    $("near").click();
  };
  $("undo").onclick = () => { plan.shape = history.pop(); render(); change(); };
  vertex.onchange = elevation;
  z.onchange = () => {
    if (vertex.value !== "-1") editGeometry(shape => {
      shape.source = "manual";
      shape.vertices[vertex.value][2] = Number.isFinite(z.valueAsNumber) ? z.valueAsNumber : null;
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
  return (frame, selected) => {
    if (!plan.shape) return;
    results.clearLayers();
    if (!frame) return;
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
    if (point) L.circleMarker([point.latitude, point.longitude],
      { radius: 5, color: "#362600", fillColor: "#ffdf38", fillOpacity: 1, interactive: false }).addTo(results);
  };
}
