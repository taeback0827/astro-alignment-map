import { metres } from "./terrain-sources.js";
import { pathsOf } from "./regions.js";

// © 3DBAG by tudelft3d and 3DGI · https://docs.3dbag.nl/en/copyright/
// RD (85000, 446000) 기준 m, 세 번째 값은 NAP 해발. 발췌 방법은 examples/README.md 참조.
export const buildings = [
  { id: "33689", ground: 0.001, ring: [
    [-51.762, -35.998, 11.290], [7.297, -11.972, 11.282], [-7.548, 24.518, 10.771],
    [-66.689, 0.412, 10.779], [-51.816, -35.859, 11.288],
  ] },
  { id: "33690", ground: 0.105, ring: [
    [18.187, -38.742, 10.948], [60.435, -21.536, 10.952], [60.305, -21.217, 10.953],
    [60.665, -21.07, 10.953], [47.998, 10.019, 10.981], [35.06, 41.885, 11.011],
    [-7.548, 24.518, 11.006],
  ] },
  { id: "37339", ground: 0.143, ring: [
    [52.338, 48.384], [48.772, 46.871], [51.653, 38.858], [55.265, 40.126],
  ] },
  { id: "26270", ground: 0.064, ring: [
    [26.358, 89.291], [7.14, 81.498], [6.918, 82.044], [5.81, 81.59], [6.032, 81.045],
    [4.022, 80.222], [-3.821, 77.199], [-7.386, 85.964], [-27.854, 77.592],
    [-25.944, 73.087], [-31.253, 70.851], [-29.213, 66.263], [-54.579, 56.026],
    [-55.235, 57.65], [-59.241, 56.032], [-63.785, 57.89], [-65.175, 57.325],
    [-71.502, 72.921], [-92.673, 64.328], [-66.689, 0.412], [50.713, 48.265],
    [42.431, 68.559], [35.95, 65.914], [33.424, 72.439], [33.34, 72.381],
  ] },
];

// 델프트 예제 구역 안에서만 쓰는 RD → 위경도 1차 근사.
const lonX = 0.00001455944, lonY = -0.00000020431;
export function localPoint(lat, lon) {
  const y = (lat - 51.997964208 - 0.00000012611 * (lon - 4.367890431) / lonX) /
    (0.000008987 - 0.00000012611 * lonY / lonX);
  return [(lon - 4.367890431 - lonY * y) / lonX, y];
}
export function latLon([x, y]) {
  // 입력란의 valueAsNumber로 왕복할 때도 같은 점이 되도록 원자료의 mm 단위에 맞춘다.
  return [51.997964208 + 0.00000012611 * x + 0.000008987 * y,
    4.367890431 + lonX * x + lonY * y].map(value => Number(value.toFixed(8)));
}

// AHN DTM 발췌본: 북서쪽 모서리부터 행 우선, NAP 0.1 mm 단위.
export function delftGrid(buffer) {
  if (buffer?.byteLength !== 4 + 460 * 420 * 2 ||
      new TextDecoder().decode(new Uint8Array(buffer, 0, 4)) !== "NAP1") return null;
  const cells = new DataView(buffer, 4);
  return {
    datum: "NAP",
    contains: (x, y) => x >= -130 && x < 100 && y > -100 && y <= 110,
    at(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const col = Math.floor((x + 130) * 2), row = Math.floor((110 - y) * 2);
      if (col < 0 || col >= 460 || row < 0 || row >= 420) return null;
      const value = cells.getInt16((row * 460 + col) * 2, true);
      return value === -32768 ? null : value / 10000;
    },
  };
}

export async function loadDelftGrid(signal) {
  return (await loadDelftTerrain(signal)).grid ?? null;
}

export async function loadDelftTerrain(signal) {
  try {
    const timeout = AbortSignal.timeout(15000);
    const response = await fetch("./examples/delft-dtm.bin", {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return { error: "표고 타일 누락" };
    if (/^11[01]/.test(response.headers.get("Warning"))) return { error: "오래된 표고 자료" };
    const buffer = await response.arrayBuffer();
    const grid = delftGrid(buffer);
    if (grid) return { grid };
    const version = new TextDecoder().decode(buffer.slice(0, 4));
    return { error: version === "NAP0" ? "오래된 표고 자료" : "표고 형식·높이 기준 미확인" };
  } catch {
    return { error: globalThis.navigator?.onLine === false ? "오프라인 · 표고 미수신" : "표고 응답 실패" };
  }
}

export function roofSettings() {
  try {
    const mode = sessionStorage.getItem("roofMode");
    const height = Number.parseFloat(sessionStorage.getItem("roofTripod"));
    return { mode: ["direct", "flat"].includes(mode) ? mode : "ground",
      tripod: Number.isFinite(height) && height >= 0 ? height : 1.6 };
  } catch {
    return { mode: "ground", tripod: 1.6 };
  }
}

export function saveRoofSettings(mode, tripod) {
  try {
    sessionStorage.setItem("roofMode", mode);
    if (Number.isFinite(tripod) && tripod >= 0) sessionStorage.setItem("roofTripod", String(tripod));
  } catch { /* 탭 저장소 접근 제한 */ }
}

export function roofSight([x, y], [tx, ty, top], grid, mode, height) {
  if (mode === "flat") return { eye: 1.65, terrain: "평지 가정" };
  const ground = grid?.datum === "NAP" ? grid.at(x, y) : null;
  const eye = mode === "direct" ? height : Number.isFinite(ground) ? ground + height : null;
  const unknown = { ground, eye, terrain: "자료 부족 · 지형 미확인" };
  if (grid?.datum !== "NAP" || !Number.isFinite(eye) || !Number.isFinite(top)) return unknown;
  if (grid.contains && (!grid.contains(x, y) || !grid.contains(tx, ty))) return unknown;
  const dx = tx - x, dy = ty - y;
  if (![x, y, tx, ty].every(Number.isFinite) || (!dx && !dy)) return unknown;
  // 각 0.5 m 셀 안에서 시선이 가장 낮은 쪽을 검사한다.
  function firstEdge(start, delta) {
    if (!delta) return Infinity;
    const edge = delta > 0 ? Math.floor(start * 2) + 1 : Math.ceil(start * 2) - 1;
    return (edge / 2 - start) / delta;
  }
  let nextX = firstEdge(x, dx), nextY = firstEdge(y, dy);
  const stepX = 0.5 / Math.abs(dx), stepY = 0.5 / Math.abs(dy);
  let missing = false;
  for (let start = 0; start < 1;) {
    const end = Math.min(nextX, nextY, 1);
    const t = (start + end) / 2;
    const z = grid.at(x + t * dx, y + t * dy);
    const low = eye + (top >= eye ? start : end) * (top - eye);
    if (!Number.isFinite(z)) missing = true;
    else if (z > low || (z === low && (start > 0 || top <= eye))) return { ground, eye, terrain: "지형 가림" };
    if (nextX <= end + 1e-12) nextX += stepX;
    if (nextY <= end + 1e-12) nextY += stepY;
    start = end > 1 - 1e-12 ? 1 : end;
  }
  return missing ? unknown : { ground, eye, terrain: "지형 통과" };
}

// 목표점은 제외하고 같은 건물의 더 가까운 벽까지 검사.
export function obstruction([x, y], eye, [tx, ty, top], blocks, margin = 0) {
  const dx = tx - x, dy = ty - y;
  if (!Number.isFinite(top)) return "자료 부족 · 기준점 높이 없음";
  const distance = Math.hypot(dx, dy);
  if (!distance) return "자료 부족 · 기준점 높이 없음";
  return trace(x, y, eye, dx / distance, dy / distance, (top - eye) / distance, distance - margin,
    blocks, undefined, [tx, ty, top]).reason;
}

// 경도가 일정한 진북 방향을 RD 격자 북쪽 기준으로 환산.
export const north = Math.atan2(-lonY, lonX);
const rad = Math.PI / 180;
export function skyObstruction([x, y], eye, azimuth, altitude, blocks, limit = Infinity, contact) {
  if (![azimuth, altitude].every(Number.isFinite) || Math.abs(altitude) > 90)
    return "자료 부족 · 천체 높이 없음";
  const bearing = azimuth * rad + north;
  return trace(x, y, eye, Math.sin(bearing), Math.cos(bearing), Math.tan(altitude * rad), limit, blocks, contact).reason;
}

// 3DBAG LoD2.2, AHN5 2023. 37716의 두 지붕은 용마루를 공유한다.
const district = [...buildings,
  { id: "28239", ring: [
    [-118.362, -57.138, 3.646], [-120.857, -48.785, 3.668],
    [-129.04, -51.251, 3.678], [-126.545, -59.605, 3.656],
  ] },
  { id: "28239", ring: [
    [-117.373, -60.452, 5.148], [-118.088, -58.055, 5.28],
    [-126.273, -60.514, 5.276], [-125.555, -62.918, 5.143],
  ] },
  { id: "28239", ring: [
    [-118.088, -58.055, 5.28], [-118.362, -57.138, 3.646],
    [-126.545, -59.605, 3.656], [-126.273, -60.514, 5.276],
  ] },
  { id: "37716", ring: [
    [-49, -41.2, 5.232], [-42.545, -38.53, 5.229], [-44.182, -34.529, 4.516],
    [-50.736, -37.209, 4.515], [-50.192, -38.538, 4.751],
  ] },
  { id: "37716", ring: [
    [-47.483, -44.587, 4.462], [-41.13, -41.989, 4.453], [-42.545, -38.53, 5.229],
    [-49, -41.2, 5.232], [-49.088, -41.236, 5.232], [-47.778, -44.437, 4.514],
    [-47.584, -44.362, 4.513],
  ] },
];

export function inDelft(plan) {
  return Math.abs(plan.latitude - 51.998) <= 0.002 && Math.abs(plan.longitude - 4.368) <= 0.003;
}

export function delftScene(origin, eye, point) {
  return { origin, eye, point, blocks: district, datum: "NAP", buildingDatum: "NAP",
    north, lat: latLon(origin)[0], limit: 135,
    contains: (x, y) => x >= -120 && x <= 20 && y >= -80 && y <= 0 };
}

// 구도에서 뺀 경계는 벽이나 개구부의 측량 자료가 아니다. 물리 자료에 없는
// 구간만 높이 미상으로 남긴다. openEdges는 건물 원자료의 확인된 개구부다.
export function courtyardBlocks(shape, blocks) {
  if (!shape?.paths?.some(path => path.role === "hole")) return blocks;
  const gaps = [];
  const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.001;
  for (const path of pathsOf(shape)) {
    if (path.role !== "hole") continue;
    const points = shape.vertices.slice(path.start, path.end).map(([lat, lon]) => localPoint(lat, lon));
    for (const [i, a] of points.entries()) {
      const b = points[(i + 1) % points.length];
      const known = blocks.some(({ ring }) => ring.some((c, j) => {
        const d = ring[(j + 1) % ring.length];
        return (same(a, c) && same(b, d)) || (same(a, d) && same(b, c));
      }));
      if (!known) gaps.push({ id: "중정 경계", ring: [a, b] });
    }
  }
  return gaps.length ? [...blocks, ...gaps] : blocks;
}

export function delftHeight(grid, mode, cameraM) {
  const height = (lat, lon) => mode === "flat" ? 0.05 :
    grid?.datum === "NAP" ? grid.at(...localPoint(lat, lon)) ?? NaN : NaN;
  if (mode === "direct") height.cameraM = cameraM;
  height.delft = (lat, lon, eye, plan) => {
    const origin = localPoint(lat, lon);
    const xy = localPoint(plan.latitude, plan.longitude);
    const vertex = district.flatMap(b => b.ring).find(([x, y]) => Math.hypot(x - xy[0], y - xy[1]) < 0.001);
    const [x, y] = vertex ?? xy;
    const scene = delftScene(origin, eye, [x, y, plan.elevationM]);
    if (plan.foreground === "building") scene.blocks = courtyardBlocks(plan.shape, scene.blocks);
    scene.starTerrain = (az, alt) => {
      if (mode === "flat") return "자료 부족";
      const angle = az * rad + scene.north;
      const end = [origin[0] + scene.limit * Math.sin(angle), origin[1] + scene.limit * Math.cos(angle),
        eye + scene.limit * Math.tan(alt * rad)];
      const { terrain } = roofSight(origin, end, grid, "direct", eye);
      return terrain === "지형 통과" ? "통과" : terrain === "지형 가림" ? "가림" : "자료 부족";
    };
    scene.front = buildingRay(scene);
    scene.terrain = roofSight(origin, scene.point, grid, mode === "flat" ? "flat" : "direct", eye).terrain;
    return scene;
  };
  return height;
}

export function buildingRay(scene, direction, contact) {
  const { origin: [x, y], eye, point: [tx, ty, z], blocks, contains } = scene;
  const unknown = { state: "자료 부족", reason: "건물 미확인" };
  if (!scene.datum || scene.datum !== scene.buildingDatum || !blocks || !Number.isFinite(eye)) return unknown;
  const distance = Math.hypot(tx - x, ty - y);
  const limit = direction ? scene.limit : distance;
  const angle = direction && direction.az * rad + scene.north;
  const dx = direction ? Math.sin(angle) : (tx - x) / distance;
  const dy = direction ? Math.cos(angle) : (ty - y) / distance;
  const slope = direction ? Math.tan(direction.alt * rad) : Number.isFinite(z) ? (z - eye) / distance : NaN;
  if (!(limit > 0) || ![limit, dx, dy, slope].every(Number.isFinite)) return unknown;
  const roof = scene.roofHeights;
  if (roof !== undefined && (!Number.isFinite(metres(1, roof?.unit)) ||
      !["absolute", "ground"].includes(roof.reference) ||
      (roof.reference === "ground" && typeof roof.groundAt !== "function"))) return unknown;
  const walls = roof ? blocks.map(block => ({ ...block, ring: block.ring.map(([a, b, h]) => {
    const ground = roof.reference === "ground" ? roof.groundAt(a, b) : 0;
    return [a, b, Number.isFinite(ground) ? ground + metres(h, roof.unit) : NaN];
  }) })) : blocks;
  const ray = trace(x, y, eye, dx, dy, slope, limit, walls,
    contact ? scene.point : undefined, direction ? undefined : scene.point);
  if (ray.state === "통과" && !(contains?.(x, y) && contains(x + limit * dx, y + limit * dy))) return unknown;
  return ray;
}

// 선 양쪽의 부호 있는 수직 거리(m). 꼭짓점 접촉과 변 전체가 겹치는 경우도 포함.
const eps = 1e-8;
function crossings(a, b) {
  if (Math.abs(a) <= eps) return Math.abs(b) <= eps ? [0, 1] : [0];
  if (Math.abs(b) <= eps) return [1];
  return a * b < 0 ? [a / (a - b)] : [];
}

// 위경도 왕복 오차 1 mm 안에서 선택한 지붕점이 놓인 변만 구별한다.
function onEdge([tx, ty, z], a, b, h, c, d, k) {
  const length2 = (c - a) ** 2 + (d - b) ** 2;
  if (!length2) return false;
  const u = Math.max(0, Math.min(1, ((tx - a) * (c - a) + (ty - b) * (d - b)) / length2));
  return Math.hypot(a + u * (c - a) - tx, b + u * (d - b) - ty, h + u * (k - h) - z) <= 0.001;
}

function* walls(x, y, dx, dy, limit, blocks, contact, endpoint) {
  for (const { id, ring, openEdges } of blocks) {
    for (const [i, [a, b, h]] of ring.entries()) {
      if (openEdges?.includes(i)) continue;
      const [c, d, k] = ring[(i + 1) % ring.length];
      const sideA = dx * (b - y) - dy * (a - x);
      const sideB = dx * (d - y) - dy * (c - x);
      for (const u of crossings(sideA, sideB)) {
        const distance = dx * (a - x + u * (c - a)) + dy * (b - y + u * (d - b));
        if (distance <= eps || distance > limit + eps) continue;
        if (endpoint && (distance >= limit - eps ||
            (limit - distance <= 0.001 && onEdge(endpoint, a, b, h, c, d, k)))) continue;
        if (!Number.isFinite(h) || !Number.isFinite(k)) yield { id, distance };
        else {
          yield { id, segment: `${id}:${i}`, distance, top: h + u * (k - h),
            selected: contact && onEdge(contact, a, b, h, c, d, k) };
        }
      }
    }
  }
}

function trace(x, y, eye, dx, dy, slope, limit, blocks, contact, endpoint) {
  if (!Number.isFinite(eye)) return { state: "자료 부족", reason: "자료 부족 · 카메라 높이 없음" };
  let missing, hit;
  for (const { id, distance, top, selected } of walls(x, y, dx, dy, limit, blocks, contact, endpoint)) {
    if (top === undefined) missing ??= id;
    else if (!selected && (!hit || distance < hit.distance) && eye + distance * slope <= top + eps) {
      hit = { id, distance, line: eye + distance * slope, height: top };
    }
  }
  if (hit) return { state: "가림", reason: `건물 가림 · ${hit.id}`, hit };
  return missing != null ? { state: "자료 부족", reason: `자료 부족 · ${missing} 높이 없음` } :
    { state: "통과", reason: "표본 건물 통과" };
}

export function roofBlocker(site, azimuth, altitude) {
  const [x, y] = localPoint(site.lat, site.lon);
  const bearing = azimuth * rad + north;
  const { latitude, longitude, z } = site.point;
  const contact = [...localPoint(latitude, longitude), z];
  const hits = [...walls(x, y, Math.sin(bearing), Math.cos(bearing), Infinity, buildings, contact)];
  const slope = Math.tan(altitude * rad);
  hits.sort((a, b) => a.distance - b.distance);
  const gap = hits.find(w => w.top === undefined);
  const hit = hits.find(w => w.top !== undefined && site.eye + w.distance * slope <= w.top + eps);
  if (!hit) return gap ? `${gap.id} 높이 미확인` : "표본 건물 통과";
  const prefix = gap?.distance < hit.distance ? "최초 위치 미확인 · " : "";
  return prefix + `${hit.selected ? "선택한 전경" : "다른 벽"} 가림 · ${hit.id}`;
}

// 가까운 처마보다 높은 부분만 뒤에서 드러난다. 높이 없는 벽 너머는 그리지 않는다.
export function roofEdges([x, y], eye, azimuth, blocks = buildings, limit = Infinity) {
  const bearing = azimuth * rad + north;
  const hits = [...walls(x, y, Math.sin(bearing), Math.cos(bearing), limit, blocks)];
  hits.sort((a, b) => a.distance - b.distance);
  const edges = [], points = [], segments = [];
  let missing = false, blockedBelow = -90;
  for (const { distance, top, segment } of hits) {
    if (top === undefined) {
      missing = true;
      continue;
    }
    const alt = Math.atan2(top - eye, distance) / rad;
    if (missing) blockedBelow = Math.max(blockedBelow, alt);
    else if (!edges.length || alt > edges.at(-1)) {
      edges.push(alt);
      segments.push(segment);
      points.push([...latLon([x + distance * Math.sin(bearing), y + distance * Math.cos(bearing)]), top]);
    }
  }
  return missing ? { edges, points, segments, missing, blockedBelow } : { edges, points, segments };
}
