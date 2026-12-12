import { alignment, skyPosition, viewpoint } from "./alignment.js";
import { buildings, localPoint, obstruction, skyObstruction } from "./roof.js";

const rad = Math.PI / 180;

// 카메라에서 본 수평 화면의 한 열과 전경의 교점들. 면 내부의 표고도 검사한다.
export function profile(plan, camera, height, blocks = buildings) {
  const { shape } = plan;
  const { lat, lon } = camera;
  const roof = plan.foreground === "building";
  const origin = roof && localPoint(lat, lon);
  const north = (plan.latitude - lat) * 111195;
  const east = (plan.longitude - lon) * 111195 * Math.cos(lat * rad);
  const angle = Math.atan2(east, north);
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const vertices = shape.vertices.map(([latitude, longitude, z]) => {
    const x = (longitude - lon) * 111195 * Math.cos(lat * rad);
    const y = (latitude - lat) * 111195;
    const depth = x * sin + y * cos;
    return { latitude, longitude, z, depth, u: (x * cos - y * sin) / depth };
  });
  const missing = { lat, lon, ground: camera.ground, tripodM: camera.tripodM, eye: camera.eye, foreground: "자료 부족" };
  if (vertices.length < (shape.type === "area" ? 3 : shape.type === "point" ? 1 : 2) ||
      vertices.some(v => !(v.depth > 0) || !Number.isFinite(v.u))) {
    return { columns: [], anchors: [missing] };
  }
  const area = shape.type === "area";
  const edges = vertices.slice(area ? 0 : 1).map((b, i) =>
    [vertices[(i + (area ? vertices.length - 1 : 0)) % vertices.length], b]);
  const interpolate = (a, b, t) => ({
    latitude: a.latitude + t * (b.latitude - a.latitude),
    longitude: a.longitude + t * (b.longitude - a.longitude),
    depth: a.depth + t * (b.depth - a.depth),
    z: Number.isFinite(a.z) && Number.isFinite(b.z) ? a.z + t * (b.z - a.z) : null,
  });
  function sample(point) {
    const { latitude, longitude } = point;
    const elevationM = shape.source === "dem" ? height(latitude, longitude) : point.z;
    if (!Number.isFinite(elevationM)) return { ...missing, point };
    const site = viewpoint({ ...plan, latitude, longitude, elevationM }, lat, lon, height, camera.tripodM, camera.errorM);
    site.point = { ...point, z: elevationM };
    if (!site.observer || !roof) {
      if (shape.errorM > 0) site.uncertain = true;
      return site;
    }
    // 원래 RD 좌표에 스냅해서 위경도 반올림으로 생기는 자기 가림을 피한다.
    const xy = localPoint(latitude, longitude);
    const target = blocks.flatMap(b => b.ring).find(([x, y]) => Math.hypot(x - xy[0], y - xy[1]) < 0.001);
    const [x, y] = target ?? xy;
    const distance = Math.hypot(x - origin[0], y - origin[1]);
    const result = obstruction(origin, site.eye, [x, y, elevationM], blocks, 0.001);
    const state = text => text.startsWith("건물") ? "가림" : text.startsWith("자료") ? "자료 부족" : "통과";
    site.foreground = state(result);
    site.trace = { state: site.foreground, reason: result, lastM: site.distance };
    site.uncertain = shape.errorM > 0;
    site.buildingTrace = (az, alt, limit, contact) => {
      const end = contact ? distance - 0.01 : limit;
      const reason = skyObstruction(origin, site.eye, az, alt, blocks, end);
      return { state: state(reason), reason, lastM: end };
    };
    return site;
  }
  const left = Math.min(...vertices.map(v => v.u)), right = Math.max(...vertices.map(v => v.u));
  const at = percent => percent === 100 ? right : left + (right - left) * percent / 100;
  const requested = at(shape.percent);
  const positions = new Set([...vertices.map(v => v.u), requested]);
  for (let i = 1; i < 48; i++) positions.add(at(100 * i / 48));
  const columns = [...positions].sort((a, b) => a - b).map(u => {
    const hits = vertices.filter(v => v.u === u);
    const crossings = [];
    for (const [a, b] of edges) {
      if ((a.u > u) === (b.u > u)) continue;
      const da = (a.u - u) * a.depth, db = (b.u - u) * b.depth;
      const p = interpolate(a, b, da / (da - db));
      crossings.push(p);
      if (a.u !== u && b.u !== u) hits.push(p);
    }
    if (area && shape.source === "dem") {
      crossings.sort((a, b) => a.depth - b.depth);
      for (let i = 1; i < crossings.length; i += 2) {
        const a = crossings[i - 1], b = crossings[i];
        for (let m = 30; m < b.depth - a.depth; m += 30) hits.push(interpolate(a, b, m / (b.depth - a.depth)));
      }
    }
    const sites = hits.map(sample);
    const visible = sites.filter(s => s.foreground === "통과").sort((a, b) => b.alt - a.alt || a.distance - b.distance);
    const unknown = sites.find(s => s.foreground === "자료 부족");
    return { u, sites, top: unknown ?? visible[0] ?? sites[0] ?? missing };
  });
  const visible = columns.map(c => c.top).filter(s => s.foreground === "통과");
  let anchors;
  if (shape.rule === "fixed") {
    const vertex = vertices[shape.index];
    const column = columns.find(c => c.u === vertex?.u);
    const fixed = column?.sites.find(s => s.point?.latitude === vertex.latitude && s.point.longitude === vertex.longitude);
    const hidden = fixed?.observer && column.sites.some(s => s.distance < fixed.distance - 0.01 && s.alt >= fixed.alt);
    anchors = [hidden ? { ...fixed, foreground: "가림" } : fixed ?? missing];
  } else if (shape.rule === "any") {
    anchors = visible;
  } else if (shape.rule === "highest") {
    const highest = Math.max(...visible.map(s => s.alt));
    const ties = visible.filter(s => highest - s.alt < 1e-8);
    anchors = [shape.tie === "right" ? ties.at(-1) : ties[0]];
  } else {
    anchors = [columns.find(c => c.u === requested).top];
  }
  if (!anchors[0]) anchors = [columns.find(c => c.top.foreground === "자료 부족")?.top ?? columns[0].top];
  return { columns, anchors };
}

export function match(plan, profile, time) {
  const { anchors } = profile;
  const sky = anchors[0].observer && skyPosition(plan, anchors[0], time);
  let best;
  for (const anchor of anchors) {
    const result = alignment(plan, anchor, time, sky);
    if (!best || (result.error ?? Infinity) < (best.error ?? Infinity)) best = { ...result, anchor };
  }
  return best;
}
