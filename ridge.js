import { pixel } from "./alignment.js";
import { pathsOf, eligibleVertex, strictlyInsideRing } from "./regions.js";

function turns(samples, high, low, closed = false) {
  const result = [];
  if (closed) {
    const start = samples.findIndex(s => s.value !== samples.at(-1).value);
    if (start < 0) return result;
    samples = [...samples.slice(start), ...samples.slice(0, start)];
  }
  for (let i = 0; i < samples.length;) {
    const first = i, { value } = samples[i++];
    if (!Number.isFinite(value)) continue;
    while (i < samples.length && samples[i].value === value) i++;
    const a = (samples[first - 1] ?? (closed && samples.at(-1)))?.value;
    const b = (samples[i] ?? (closed && samples[0]))?.value;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const kind = value > Math.max(a, b) ? high : value < Math.min(a, b) ? low : null;
    if (!kind) continue;
    const points = samples.slice(first, i).map(s => s.point);
    result.push({ kind, value, points, point: points[Math.floor((points.length - 1) / 2)] });
  }
  return result;
}

export function outlineSuggestions(columns) {
  const samples = [];
  let previous;
  for (const column of columns) {
    const { top } = column;
    const component = top?.component ?? column.component;
    const current = top && top.foreground === "통과" && !top.empty && top.eligible !== false ? component : undefined;
    if (samples.length && (previous !== current || (current === null && previous !== undefined))) {
      samples.push({ value: null, point: null });
    }
    samples.push({
      value: top && top.foreground === "통과" && !top.empty && top.eligible !== false
        && Number.isFinite(top.alt) && top.point ? Math.round(top.alt * 1e8) / 1e8 : null,
      point: top?.point && [top.point.latitude, top.point.longitude, top.point.z],
    });
    previous = current;
  }
  return turns(samples, "윤곽 높은 곳", "윤곽 낮은 곳");
}

export function interiorFractions(a, b, zoom) {
  const [x0, y0] = pixel(...a, zoom), [x1, y1] = pixel(...b, zoom);
  const count = Math.abs(x1 - x0) + Math.abs(y1 - y0);
  if (!Number.isFinite(count) || count > 4096) return;
  const width = 256 * 2 ** zoom;
  const cuts = [1];
  for (let x = Math.min(x0, x1) + 1; x <= Math.max(x0, x1); x++) {
    cuts.push((x * 360 / width - 180 - a[1]) / (b[1] - a[1]));
  }
  for (let y = Math.min(y0, y1) + 1; y <= Math.max(y0, y1); y++) {
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / width))) * 180 / Math.PI;
    cuts.push((lat - a[0]) / (b[0] - a[0]));
  }
  const fractions = [];
  let start = 0;
  for (const end of cuts.sort((x, y) => x - y)) {
    if (end - start <= 1e-9) continue;
    fractions.push((start + end) / 2);
    start = end;
  }
  return fractions;
}

function surface(vertices, height, holeRings = []) {
  const zoom = height.zoom ?? 11;
  const corners = vertices.map(([lat, lon]) => pixel(lat, lon, zoom));
  const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
  const cells = new Map();
  const width = 256 * 2 ** zoom;
  const count = (Math.max(...ys) - Math.min(...ys) + 1) * (Math.max(...xs) - Math.min(...xs) + 1);
  if (!Number.isFinite(count) || count > 65536) return { result: [], missing: true };
  for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / width))) * 180 / Math.PI;
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      const lon = (x + 0.5) * 360 / width - 180;
      if (!strictlyInsideRing([lat, lon], vertices)) continue;
      if (holeRings.some(ring => strictlyInsideRing([lat, lon], ring))) continue;
      cells.set(y * width + x, [lat, lon, height(lat, lon)]);
    }
  }
  const offsets = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  const seen = new Set(), result = [];
  for (const [key, [,, value]] of cells) {
    if (seen.has(key) || !Number.isFinite(value)) continue;
    const flat = new Set([key]), higher = new Set();
    let complete = true, lower = false;
    for (const k of flat) {
      seen.add(k);
      for (const d of offsets) {
        const z = cells.get(k + d)?.[2];
        if (!Number.isFinite(z)) complete = false;
        else if (z === value) flat.add(k + d);
        else if (z > value) higher.add(k + d);
        else lower = true;
      }
    }
    if (!complete || !lower) continue;
    let groups = 0;
    for (const start of higher) {
      groups++;
      const component = new Set([start]);
      for (const k of component) {
        for (const d of offsets) if (higher.delete(k + d)) component.add(k + d);
      }
    }
    if (groups === 1) continue;
    const points = [...flat].map(k => cells.get(k));
    const mean = axis => points.reduce((sum, p) => sum + p[axis], 0) / points.length;
    const lat = mean(0), lon = mean(1);
    const distance = p => Math.hypot(p[0] - lat, (p[1] - lon) * Math.cos(lat * Math.PI / 180));
    const point = points.reduce((a, b) => distance(a) <= distance(b) ? a : b);
    result.push({ kind: groups ? "안부" : "봉우리", point, points, value });
  }
  return { result, missing: !cells.size || [...cells.values()].some(p => !Number.isFinite(p[2])) };
}

export function terrainSuggestions(shape, height) {
  const area = shape.type === "area";
  if (shape.vertices.length < (area ? 3 : 2)) return { result: [], missing: true };
  const paths = pathsOf(shape);
  if (area && shape.source === "dem") {
    const result = [];
    let missing = false;
    for (const [i, path] of paths.entries()) {
      if (path.role === "hole") continue;
      const ring = shape.vertices.slice(path.start, path.end);
      const holes = [];
      for (let j = i + 1; paths[j]?.role === "hole"; j++)
        holes.push(shape.vertices.slice(paths[j].start, paths[j].end));
      const part = surface(ring, height, holes);
      result.push(...part.result);
      missing ||= part.missing;
    }
    return { result, missing };
  }
  const result = [];
  let missing = false;
  const excluded = new Set(shape.excludedEdges);
  for (const path of paths) {
    const samples = [];
    const count = path.end - path.start;
    for (let i = 0; i < count; i++) {
      const index = path.start + i;
      const p = shape.vertices[index];
      const prevIndex = i > 0 ? index - 1 : -1;
      if (i > 0 && excluded.has(prevIndex)) {
        samples.push({ value: null });
      } else if (i > 0 && shape.source === "dem") {
        const prev = shape.vertices[prevIndex];
        const steps = Math.ceil(Math.hypot(p[0] - prev[0],
          (p[1] - prev[1]) * Math.cos(p[0] * Math.PI / 180)) * 111195 / 30);
        const fractions = height.zoom === 15 ? interiorFractions(prev.slice(0, 2), p.slice(0, 2), height.zoom)
          : Array.from({ length: steps - 1 }, (_, j) => (j + 1) / steps);
        if (!fractions) return { result: [], missing: true };
        for (const t of fractions) {
          const lat = prev[0] + (p[0] - prev[0]) * t;
          const lon = prev[1] + (p[1] - prev[1]) * t;
          const value = height(lat, lon);
          samples.push({ point: [lat, lon, value], value });
          if (!Number.isFinite(value)) missing = true;
        }
      }
      const point = shape.source === "dem" && height.zoom === 15 && !shape.vertexData?.[index]?.correction
        ? [p[0], p[1], height(p[0], p[1])] : p;
      samples.push({ point, value: eligibleVertex(shape, index) ? point[2] : null });
      if (!Number.isFinite(point[2])) missing = true;
    }
    if (area && excluded.has(path.end - 1)) samples.push({ value: null });
    result.push(...turns(samples, "봉우리", "안부", area));
  }
  return { result, missing };
}
