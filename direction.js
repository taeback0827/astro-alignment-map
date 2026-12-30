import { buildings, latLon } from "./roof.js";
import { projectRoof } from "./roof-pick.js";
import { displacement } from "./alignment.mjs";
import { pathsOf } from "./regions.js";

const rad = Math.PI / 180;
const compass = ["북쪽", "북동쪽", "동쪽", "남동쪽", "남쪽", "남서쪽", "서쪽", "북서쪽"];
const $ = id => document.getElementById(id);

export function lookDirection(bearing) {
  const i = Math.round(bearing / 45);
  return `${compass[(i + 4) % 8]}에서 ${compass[i % 8]}으로`;
}

function describe({ az: bearing, width: tolerance }) {
  return `${lookDirection(bearing)} 촬영 · ${bearing}° ±${tolerance}°`;
}

// 위에서 본 외곽선의 감김 순서로 외벽 안쪽을 향하는 법선을 구한다.
export function facingWall(points, edge) {
  let area = 0;
  for (const [i, [x, y]] of points.entries()) {
    const [u, v] = points[(i + 1) % points.length];
    area += x * v - y * u;
  }
  const [x, y] = points[edge], [u, v] = points[(edge + 1) % points.length];
  if (!area || (x === u && y === v)) return;
  return (Math.atan2((y - v) * Math.sign(area), (u - x) * Math.sign(area)) / rad + 360) % 360;
}

export function directionEditor(plan, change, roofRef, draft) {
  const bearing = $("bearing"), tolerance = $("spread"), view = $("orbit");
  const wall = $("wall"), map = $("directionMap");
  let points, paths = [], wallEdges = [], closed, ground, actual, previousSegment;

  function draw(canvas, angle) {
    const ctx = canvas.getContext("2d");
    const top = canvas === map;
    const scale = 72 / Math.max(1, ...points.map(([x, y, z]) =>
      Math.hypot(x, y, top ? 0 : z ?? 0, top ? 0 : ground ?? 0)));
    const project = projectRoof([0, 0, 0], angle, top ? 90 : 30, scale);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, 240, 240);
    ctx.translate(-180, -50);
    ctx.strokeStyle = "#99420d";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const path of paths) {
      const ring = points.slice(path.start, path.end);
      const count = ring.length;
      if (!count) continue;
      const last = closed ? count : count - 1;
      for (let i = 0; i < last; i++) {
        const point = ring[i], next = ring[(i + 1) % count];
        if (!top && !Number.isFinite(point[2])) continue;
        if (top || Number.isFinite(next[2])) {
          ctx.moveTo(...project(point));
          ctx.lineTo(...project(next));
        }
        if (!top && ground != null) {
          if (Number.isFinite(point[2])) {
            ctx.moveTo(...project(point));
            ctx.lineTo(...project([point[0], point[1], ground]));
          }
          if (Number.isFinite(next[2])) {
            ctx.moveTo(...project(next));
            ctx.lineTo(...project([next[0], next[1], ground]));
          }
        }
      }
    }
    ctx.stroke();
    ctx.fillStyle = "#99420d";
    ctx.font = "13px sans-serif";
    const labels = [];
    for (const path of paths) {
      for (let i = 0; i < path.end - path.start; i++) {
        const p = points[path.start + i];
        if (top || Number.isFinite(p[2])) {
          const [x, y] = project(p);
          const number = path.start + i + 1;
          const nearby = labels.find(label => Math.hypot(label.x - x, label.y - y) < 14);
          if (nearby) nearby.numbers.push(number);
          else labels.push({ x, y, numbers: [number] });
        }
      }
    }
    for (const { x, y, numbers } of labels) {
      ctx.textAlign = x < 300 ? "right" : "left";
      ctx.fillText(numbers.join(","), x + (x < 300 ? -6 : 6), y - 6);
    }
    ctx.resetTransform();
    ctx.fillStyle = "#153a40";
    ctx.beginPath();
    ctx.arc(120, 120, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  view.oninput = () => {
    $("viewAngle").textContent = `${view.value}°`;
    draw($("directionView"), view.valueAsNumber);
  };
  function suggest(value) {
    bearing.value = +value.toFixed(4) % 360;
    preview();
  }
  $("useView").onclick = () => suggest(view.valueAsNumber);
  $("usePin").onclick = () => suggest(actual);
  const suggestedWall = () => {
    const edge = wallEdges[+wall.value];
    return edge ? facingWall(edge.ring, edge.index) : undefined;
  };
  $("useWall").onclick = () => suggest(suggestedWall());

  function preview() {
    draw(map, 0);
    const valid = bearing.validity.valid && tolerance.validity.valid;
    $("directionDraft").textContent = valid
      ? describe({ az: bearing.valueAsNumber % 360, width: tolerance.valueAsNumber })
      : "방위 0~360°, 허용 각도 0~180°를 입력하세요.";
    $("applyDirection").disabled = !valid;
    if (!valid) return;
    const ctx = map.getContext("2d");
    ctx.save();
    ctx.translate(120, 120);
    ctx.rotate(bearing.valueAsNumber * rad);
    ctx.fillStyle = "#00756930";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 105, (90 - tolerance.valueAsNumber) * rad, (90 + tolerance.valueAsNumber) * rad);
    ctx.fill();
    ctx.fillStyle = "#00675d";
    ctx.fillRect(-2, 20, 4, 72);
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.lineTo(-8, 23);
    ctx.lineTo(8, 23);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 92, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  function drag(event) {
    const box = map.getBoundingClientRect();
    const x = box.left + box.width / 2 - event.clientX;
    const y = event.clientY - box.top - box.height / 2;
    if (Math.hypot(x, y) > 5) suggest(Math.round(Math.atan2(x, y) / rad + 360) % 360);
  }
  map.onpointerdown = event => {
    map.setPointerCapture(event.pointerId);
    drag(event);
  };
  map.onpointermove = event => {
    if (map.hasPointerCapture(event.pointerId)) drag(event);
  };
  bearing.oninput = tolerance.oninput = preview;
  function save(direction) {
    plan.direction = direction;
    $("directionState").textContent = direction ? describe(direction) : "방향 제한 없음";
    $("clearDirection").disabled = !direction;
  }
  $("applyDirection").onclick = () => {
    save({ az: bearing.valueAsNumber % 360, width: tolerance.valueAsNumber });
    change();
  };
  $("clearDirection").onclick = () => {
    save(undefined);
    change();
  };
  bearing.value = plan.direction?.az ?? 0;
  tolerance.value = plan.direction?.width ?? 5;
  save(plan.direction);
  if (draft !== null && Number.isFinite(+draft) && +draft >= 0 && +draft < 360) {
    bearing.value = draft;
    view.value = Math.round(+draft) % 360;
    $("shootingDirection").open = true;
  }

  // 첫 시간대 계산이 끝나기 전에도 회전과 직접 입력을 사용할 수 있다.
  render();
  return render;

  function render(site) {
    const { shape } = plan;
    const fixed = shape?.needsReselection ? undefined :
      shape?.rule === "segment" ? shape.segment.point :
      shape?.rule === "fixed" && (shape.index === -1 ? shape.pin : shape.vertices[shape.index]);
    const target = site?.point;
    const [lat, lon, z] = fixed || (target && [target.latitude, target.longitude, target.z]) ||
      [plan.latitude, plan.longitude, plan.elevationM];
    const roof = plan.foreground === "building" && (!shape || shape.source === "3dbag");
    const block = roof && buildings.find(b => !shape && roofRef ? b.id === roofRef.id : b.ring.some(p => {
      const [a, o] = latLon(p);
      return Math.abs(a - lat) < 1e-7 && Math.abs(o - lon) < 1e-7;
    }));
    const vertices = shape?.vertices ?? (block ? block.ring.map(p => [...latLon(p), p[2]]) : []);
    paths = shape ? pathsOf(shape) : [];
    if (!shape && block) paths = [{ start: 0, end: vertices.length, role: "outer" }];
    closed = shape ? shape.type === "area" : !!block;
    ground = block && Number.isFinite(z) ? block.ground - z : null;
    points = vertices.map(([a, o, h]) => {
      const { bearing, metres: distance } = displacement([lat, lon], [a, o]);
      return [distance * Math.sin(bearing * rad), distance * Math.cos(bearing * rad),
        Number.isFinite(h) && Number.isFinite(z) ? h - z : null];
    });
    actual = site?.az;
    $("usePin").disabled = !Number.isFinite(actual);
    wallEdges = [];
    if (roof && closed) for (const path of paths) {
      if (path.role === "hole") continue;
      const count = path.end - path.start;
      if (count < 3) continue;
      const ring = points.slice(path.start, path.end);
      for (let i = 0; i < count; i++) wallEdges.push({
        path, ring, index: i, start: path.start + i, end: path.start + ((i + 1) % count),
      });
    }
    const known = wallEdges.length > 0;
    const old = wall.value;
    wall.replaceChildren(...(known ? wallEdges.map((edge, i) =>
      new Option(`${edge.start + 1}–${edge.end + 1}번 외벽 · ${edge.path.role === "part" ? "분리 부분" : "바깥 경계"}`, i))
      : [new Option("면 방향 미확인", "")]));
    if (known && old !== "" && +old < wallEdges.length) wall.value = old;
    if (known && shape?.segment && shape.segment !== previousSegment) {
      const { start, end } = shape.segment;
      const index = wallEdges.findIndex(edge =>
        (edge.start === start && edge.end === end) || (edge.start === end && edge.end === start));
      if (index >= 0) wall.value = String(index);
    }
    previousSegment = shape?.segment;
    wall.disabled = !known;
    wall.onchange = () => {
      $("useWall").disabled = !known || !Number.isFinite(suggestedWall());
    };
    wall.onchange();
    $("directionCenter").textContent = `기준점 ${lat.toFixed(6)}°, ${lon.toFixed(6)}°`;
    view.oninput();
    preview();
  }
}
