import { buildings, latLon, obstruction } from "./roof.js";

export const source = "3DBAG · AHN5 2023";
export const sample = {
  id: "시험동", ground: 0, spire: [0, 4, 14],
  ring: [[-6, 0, 10], [6, 0, 10], [6, 8, 10], [-6, 8, 10]],
};

export function parts({ id, ring, spire }) {
  if (!ring.every(p => Number.isFinite(p[2]))) return [];
  const result = ring.map(point => ({ id, kind: "꼭짓점", point }));
  if (spire) result.push({ id, kind: "첨탑", point: spire });
  return result;
}

function edge(a, b, t) {
  return a.map((v, i) => v + (b[i] - v) * t);
}

export function projectRoof(center, yaw, pitch, scale) {
  const a = yaw * Math.PI / 180, b = pitch * Math.PI / 180;
  return point => {
    const [x, y, z] = point.map((v, i) => v - center[i]);
    const across = x * Math.cos(a) - y * Math.sin(a);
    const away = x * Math.sin(a) + y * Math.cos(a);
    return [300 + scale * across, 170 - scale * (z * Math.cos(b) + away * Math.sin(b)),
      away * Math.cos(b) - z * Math.sin(b)];
  };
}

export function nearby(blocks, project, x, y, radius) {
  const hits = [];
  function add(part) {
    const [u, v, depth] = project(part.point);
    const distance = Math.hypot(u - x, v - y);
    if (distance <= radius) hits.push({ ...part, depth, distance });
  }
  for (const block of blocks) {
    const vertices = parts(block);
    if (!vertices.length) continue;
    vertices.forEach(add);
    const { id, ring } = block;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const [u, v] = project(a), [s, w] = project(b);
      const dx = s - u, dy = w - v;
      const t = ((x - u) * dx + (y - v) * dy) / (dx * dx + dy * dy);
      if (t > 0 && t < 1) add({ id, kind: "모서리", point: edge(a, b, t) });
    });
  }
  return hits.sort((a, b) => a.depth - b.depth || a.distance - b.distance);
}

export function highest(block, rule, site, eye, blocks) {
  let candidates = parts(block);
  if (rule === "building" && !block.spire) return [];
  if (rule === "roof") candidates = candidates.filter(p => p.kind !== "첨탑");
  if (rule === "visible" && candidates.length) {
    if (!Number.isFinite(eye)) return [];
    // 변 중간이 양 끝보다 카메라에 가까워 고도각이 더 클 수 있다.
    block.ring.forEach((a, i) => {
      const b = block.ring[(i + 1) % block.ring.length];
      const count = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25);
      for (let j = 1; j < count; j++) {
        candidates.push({ id: block.id, kind: "모서리", point: edge(a, b, j / count) });
      }
    });
    candidates = candidates.filter(p => obstruction(site, eye, p.point, blocks) === "표본 건물 통과");
  }
  const scores = candidates.map(({ point: [x, y, z] }) => rule === "visible"
    ? Math.atan2(z - eye, Math.hypot(x - site[0], y - site[1])) : z);
  const max = Math.max(...scores);
  return candidates.filter((_, i) => max - scores[i] < 1e-10);
}

export function roofReference({ id, kind, point }) {
  return { id, kind, point, source, datum: "EPSG:7415 · NAP" };
}

export function verifiedRoof(p) {
  const ref = p.roof;
  if (!ref) return true;
  const block = buildings.find(b => b.id === ref.id);
  if (!block || ref.source !== source || ref.datum !== "EPSG:7415 · NAP" ||
      !Array.isArray(ref.point) || ref.point.length !== 3 || !ref.point.every(Number.isFinite)) return false;
  const [lat, lon] = latLon(ref.point);
  if (p.foreground !== "building" || lat !== p.latitude || lon !== p.longitude || ref.point[2] !== p.elevationM) return false;
  const vertices = parts(block);
  if (ref.kind !== "모서리") return vertices.some(v =>
    v.kind === ref.kind && v.point.every((n, i) => n === ref.point[i]));
  return vertices.length > 0 && block.ring.some((a, i) => {
    const b = block.ring[(i + 1) % block.ring.length];
    const axis = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? 0 : 1;
    const t = (ref.point[axis] - a[axis]) / (b[axis] - a[axis]);
    return t >= 0 && t <= 1 && edge(a, b, t).every((v, j) => Math.abs(v - ref.point[j]) < 1e-8);
  });
}
