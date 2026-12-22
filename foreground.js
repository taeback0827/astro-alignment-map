import { alignment, skyPosition, viewpoint } from "./alignment.js";
import { centerLimits, foregroundAngles } from "./alignment.mjs";
import { interiorFractions } from "./ridge.js";
import { buildings, localPoint, obstruction, skyObstruction } from "./roof.js";

const rad = Math.PI / 180;

// 꼭짓점 번호는 추가·수정 중에도 유지된다. 방향을 바꿔도 같은 순서로 보간한다.
export function segmentPoint({ vertices, source }, start, end, ratio, height) {
  const a = vertices[Math.min(start, end)], b = vertices[Math.max(start, end)];
  const t = start < end ? ratio : 1 - ratio;
  const mix = i => (1 - t) * a[i] + t * b[i];
  const lat = mix(0), lon = mix(1);
  const z = source === "dem" ? height(lat, lon)
    : t === 0 ? a[2] : t === 1 ? b[2]
    : Number.isFinite(a[2]) && Number.isFinite(b[2]) ? mix(2) : null;
  return { start, end, ratio, source, point: [lat, lon, Number.isFinite(z) ? z : null] };
}

// 카메라에서 본 수평 화면의 한 열과 전경의 교점들. 면 내부의 표고도 검사한다.
export function profile(plan, camera, height, blocks = buildings) {
  const { shape } = plan;
  const { lat, lon } = camera;
  const roof = plan.foreground === "building";
  const origin = roof && localPoint(lat, lon);
  const segment = shape.rule === "segment" && shape.segment;
  const pin = segment ? segment.point : shape.index === -1 && shape.pin;
  const selected = segment || shape.rule === "fixed" ? pin || shape.vertices[shape.index] : null;
  const north = ((selected?.[0] ?? plan.latitude) - lat) * 111195;
  const east = ((selected?.[1] ?? plan.longitude) - lon) * 111195 * Math.cos(lat * rad);
  const angle = Math.atan2(east, north);
  const sin = Math.sin(angle), cos = Math.cos(angle);
  function project([latitude, longitude, z], index) {
    const x = (longitude - lon) * 111195 * Math.cos(lat * rad);
    const y = (latitude - lat) * 111195;
    const depth = x * sin + y * cos;
    const offset = x * cos - y * sin;
    // 같은 고정 시선 위의 점이 회전 반올림으로 다른 열에 갈라지는 현상 방지
    const lateral = selected && Math.abs(offset) < 1e-8 ? 0 : offset;
    return { latitude, longitude, z, index, depth, lateral, u: lateral / depth };
  }
  const vertices = shape.vertices.map(project);
  // 면 내부나 변 위의 채택점은 시선 검사에만 넣고 원래 경계는 바꾸지 않는다.
  const fixedPin = selected && pin && project(pin, -1);
  const front = vertices.filter(v => v.depth > 0 && Number.isFinite(v.u));
  if (fixedPin?.depth > 0) front.push(fixedPin);
  const missing = { lat, lon, ground: camera.ground, tripodM: camera.tripodM, eye: camera.eye, foreground: "자료 부족" };
  if (vertices.length < (shape.type === "area" ? 3 : shape.type === "point" ? 1 : 2) ||
      !front.length || (!selected && front.length !== vertices.length)) {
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
  function elevation(point) {
    const correction = shape.vertexData?.[point.index]?.correction;
    return shape.source === "dem" && !correction && !(segment && point === fixedPin && height.zoom !== 15)
      ? height(point.latitude, point.longitude) : point.z;
  }
  function sample(point, blocker) {
    const { latitude, longitude } = point;
    const correction = shape.vertexData?.[point.index]?.correction;
    const elevationM = elevation(point);
    if (!Number.isFinite(elevationM)) return { ...missing, point: { ...point, z: null } };
    const site = viewpoint({ ...plan, latitude, longitude, elevationM }, lat, lon, height, camera.tripodM, camera.errorM, blocker);
    if (!site) return null;
    site.point = { ...point, z: elevationM };
    site.heightErrorM = correction?.errorM ?? shape.errorM;
    if (!site.observer || !roof || site.scene) {
      if (site.heightErrorM > 0) site.uncertain = true;
      return site;
    }
    // 원래 RD 좌표에 스냅해서 위경도 반올림으로 생기는 자기 가림을 피한다.
    const xy = localPoint(latitude, longitude);
    const target = blocks.flatMap(b => b.ring).find(([x, y]) => Math.hypot(x - xy[0], y - xy[1]) < 0.001);
    const [x, y] = target ?? xy;
    const roofPoint = [x, y, elevationM];
    const wall = obstruction(origin, site.eye, roofPoint, blocks, 0.001);
    const terrain = height.roofSight?.(origin, roofPoint, site.eye);
    const reasons = [wall, terrain].filter(Boolean);
    const state = text => text.includes("가림") ? "가림" : text.startsWith("자료") ? "자료 부족" : "통과";
    const reason = reasons.filter(r => state(r) === "가림").join(" · ") ||
      reasons.find(r => state(r) === "자료 부족") || reasons.join(" · ");
    site.foreground = state(reason);
    site.trace = { state: site.foreground, reason, lastM: site.distance };
    site.uncertain = site.heightErrorM > 0;
    site.buildingTrace = (az, alt, limit, contact) => {
      const reason = skyObstruction(origin, site.eye, az, alt, blocks, limit, contact ? roofPoint : undefined);
      return { state: state(reason), reason, lastM: limit };
    };
    return site;
  }
  const left = Math.min(...front.map(v => v.u)), right = Math.max(...front.map(v => v.u));
  const at = percent => percent === 100 ? right : left + (right - left) * percent / 100;
  const requested = at(shape.percent);
  const positions = new Set(front.map(v => v.u));
  if (shape.rule !== "any") positions.add(requested);
  for (let i = 1; i < 48; i++) positions.add(at(100 * i / 48));
  function columnAt(u) {
    const hits = front.filter(v => v.u === u);
    const crossings = [];
    for (const [a, b] of edges) {
      // 화면 뒤의 꼭짓점까지 이어진 변도 카메라 앞에서 교차할 수 있다.
      const da = a.u === u ? 0 : a.lateral - u * a.depth;
      const db = b.u === u ? 0 : b.lateral - u * b.depth;
      if ((da > 0) === (db > 0)) continue;
      const p = interpolate(a, b, da / (da - db));
      if (!(p.depth > 0)) continue;
      crossings.push(p);
      if (a.u !== u && b.u !== u) hits.push(p);
    }
    if (area && shape.source === "dem") {
      crossings.sort((a, b) => a.depth - b.depth);
      for (let i = 1; i < crossings.length; i += 2) {
        const a = crossings[i - 1], b = crossings[i];
        if (height.zoom === 15) {
          const t = interiorFractions([a.latitude, a.longitude], [b.latitude, b.longitude], height.zoom);
          if (!t || hits.length + t.length > 512) return { u, sites: [], top: missing, limited: true };
          for (const ratio of t) hits.push(interpolate(a, b, ratio));
        } else {
          for (let m = 30; m < b.depth - a.depth; m += 30) hits.push(interpolate(a, b, m / (b.depth - a.depth)));
        }
      }
    }
    // 고정점이 없는 Z15 면 열은 모든 표고를 먼저 읽고 높은 고도각부터 가림 검사
    if (height.zoom === 15 && area && shape.source === "dem" && Number.isFinite(camera.eye) &&
        !hits.some(p => p === fixedPin || p === vertices[shape.index] && selected)) {
      const ranked = hits.map(point => {
        const elevationM = elevation(point);
        const alt = Number.isFinite(elevationM) ? foregroundAngles({ ...point, elevationM }, lat, lon, camera.eye).altitude
          : Infinity;
        return { point, alt };
      });
      ranked.sort((a, b) => b.alt - a.alt || a.point.depth - b.point.depth);
      const sites = [];
      let blocker;
      for (const { point } of ranked) {
        const top = sample(point, blocker);
        if (!top) continue;
        blocker = top.trace?.blocker;
        if (!sites.length || top.foreground !== "가림") sites.push(top);
        if (top.foreground !== "가림") return { u, sites, top };
      }
      return { u, sites, top: sites[0] ?? missing };
    }
    const sites = hits.map(p => sample(p));
    const visible = sites.filter(s => s.foreground === "통과").sort((a, b) => b.alt - a.alt || a.distance - b.distance);
    const unknown = sites.find(s => s.foreground === "자료 부족");
    return { u, sites, top: unknown ?? visible[0] ?? sites[0] ?? missing };
  }
  const columns = [...positions].sort((a, b) => a - b).map(columnAt);
  if (columns.some(c => c.limited)) return { columns: [], anchors: [missing] };
  const visible = columns.map(c => c.top).filter(s => s.foreground === "통과");
  let anchors;
  if (shape.rule === "fixed" || segment) {
    const vertex = fixedPin || vertices[shape.index];
    const column = columns.find(c => c.u === vertex?.u);
    const fixed = column?.sites.find(s => s.point?.index === vertex.index);
    const blocker = fixed?.observer && fixed.foreground !== "가림" && column.sites.filter(s =>
      s.distance < fixed.distance - 0.01 && s.alt >= fixed.alt).sort((a, b) => a.distance - b.distance)[0];
    const gap = fixed?.foreground === "통과" && column.sites.filter(s =>
      s.point.depth < fixed.point.depth - 0.01 && !Number.isFinite(s.point.z))
      .sort((a, b) => a.point.depth - b.point.depth)[0];
    if (blocker) {
      anchors = [{ ...fixed, foreground: "가림",
        trace: { state: "가림", reason: "같은 형상의 앞쪽 표본", lastM: blocker.distance,
          shapeBlock: { m: blocker.distance, height: blocker.point.z } } }];
    } else if (gap) {
      anchors = [{ ...fixed, foreground: "자료 부족",
        trace: { ...fixed.trace, state: "자료 부족", missing: true, range: "미확인",
          reason: "앞쪽 형상 높이 누락", lastM: gap.point.depth, shapeGap: gap.point.depth } }];
    } else {
      anchors = [fixed ?? missing];
    }
  } else if (shape.rule === "any") {
    anchors = visible;
  } else if (shape.rule === "highest") {
    const highest = Math.max(...visible.map(s => s.alt));
    const ties = visible.filter(s => highest - s.alt < 1e-8);
    anchors = [shape.tie === "right" ? ties.at(-1) : ties[0]];
  } else {
    anchors = [columns.find(c => c.u === requested).top];
  }
  const unknown = columns.find(c => c.top.foreground === "자료 부족")?.top;
  if (!anchors[0]) anchors = [unknown ?? columns[0].top];
  return shape.rule === "any" ? { columns, anchors, unresolved: unknown, columnAt } : { columns, anchors };
}

export function match(plan, profile, time) {
  const { anchors } = profile;
  const sky = anchors[0].observer && skyPosition(plan, anchors[0], time);
  let best;
  function check(anchor) {
    const result = alignment(plan, anchor, time, sky, profile.columns);
    if (!best || (result.error ?? Infinity) < (best.error ?? Infinity) ||
        (best.error === undefined && result.state === "자료 부족")) best = { ...result, anchor };
    return result;
  }
  if (!profile.columnAt || anchors[0].foreground !== "통과") {
    for (const anchor of anchors) check(anchor);
  } else {
    const disk = plan.target === "moon" && plan.moonCriterion === "disk";
    const lower = plan.target === "moon" && plan.moonCriterion === "lower";
    const limits = centerLimits(plan);
    function probe({ u, top }) {
      const r = check(top);
      if (top.foreground !== "통과") return;
      return { u, x: disk || lower ? r.x : r.x - (r.target?.x ?? plan.offsetXDeg),
        y: lower ? r.y - r.radiusDeg - r.target.gap : disk ? r.y : r.y - (r.target?.y ?? plan.offsetYDeg),
        tolerance: lower ? plan.contactToleranceDeg : disk ? r.radiusDeg : null };
    }
    // 양 끝의 오차는 탐색 범위를 좁히는 데만 쓴다. 중간 열의 높이와 가림은 새로 검사한다.
    let remaining = 64;
    function refine(a, b) {
      const tx = a.tolerance ?? limits.x, ty = a.tolerance ?? limits.y;
      const lx = Math.min(tx, best.error ?? Infinity), ly = Math.min(ty, best.error ?? Infinity);
      if (Math.min(a.x, b.x) > lx || Math.max(a.x, b.x) < -lx ||
          Math.min(a.y, b.y) > ly || Math.max(a.y, b.y) < -ly ||
          Math.abs(a.x - b.x) > 180 || Math.abs(a.y - b.y) > 180) return;
      if ((Math.abs(a.x - b.x) <= tx / 4 && Math.abs(a.y - b.y) <= ty / 4) || best.error === 0) return;
      const u = (a.u + b.u) / 2;
      if (!remaining || u === a.u || u === b.u) {
        if (best.error === undefined) best = { ...best, state: "자료 부족" };
        return;
      }
      remaining--;
      const mid = probe(profile.columnAt(u));
      if (!mid) return;
      refine(a, mid);
      refine(mid, b);
    }
    let previous;
    for (const column of profile.columns) {
      const current = column.top.foreground === "통과" ? probe(column) : undefined;
      if (previous && current) refine(previous, current);
      previous = current;
    }
  }
  if (best.error === undefined && best.state !== "자료 부족" && profile.unresolved) {
    const anchor = profile.unresolved;
    return { ...alignment(plan, anchor, time, sky), anchor };
  }
  return best;
}
