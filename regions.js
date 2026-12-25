// 전경 형상의 바깥/구멍/분리 부분과 선택 제외 변을 다루는 공용 기하.
const eps = 1e-12;

export function pathsOf(shape) {
  const n = shape?.vertices?.length ?? 0;
  if (!n) return [];
  if (!shape.paths?.length) return [{ start: 0, end: n, role: "outer" }];
  return shape.paths.map((path, i) => ({
    start: path.start,
    end: shape.paths[i + 1]?.start ?? n,
    role: path.role,
  }));
}

function ringEdges(shape, path) {
  const count = path.end - path.start;
  if (shape.type === "point" || count < 2) return [];
  const closed = shape.type === "area";
  const last = closed ? count : count - 1;
  const result = [];
  for (let i = 0; i < last; i++) {
    const start = path.start + i;
    const end = path.start + ((i + 1) % count);
    result.push({ start, end });
  }
  return result;
}

export function edgesOf(shape) {
  const excluded = new Set(shape?.excludedEdges ?? []);
  return pathsOf(shape).flatMap(path => ringEdges(shape, path))
    .map(edge => ({ ...edge, excluded: excluded.has(edge.start) }));
}

export function edgeFor(shape, a, b) {
  return edgesOf(shape).find(edge =>
    (edge.start === a && edge.end === b) || (edge.start === b && edge.end === a));
}

// 점이 꼭짓점인지, 변 위(끝점 제외)인지 판정한다. 위경도 2차원 기준.
function onSegment(p, a, b) {
  if (a[0] === b[0] && a[1] === b[1]) return false;
  const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const scale = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (Math.abs(cross) > scale * eps) return false;
  const dot = (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1]);
  const length2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
  return dot > eps * length2 && dot < (1 - eps) * length2;
}

function nearPoint(p, q) {
  return Math.abs(p[0] - q[0]) <= 1e-12 && Math.abs(p[1] - q[1]) <= 1e-12;
}

export function strictlyInsideRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    if ((a[0] > p[0]) !== (b[0] > p[0]) &&
        p[1] < a[1] + (p[0] - a[0]) * (b[1] - a[1]) / (b[0] - a[0])) inside = !inside;
  }
  return inside;
}

function ringPoints(shape, path) {
  return shape.vertices.slice(path.start, path.end).map(p => [p[0], p[1]]);
}

function pointKind(shape, p) {
  const paths = pathsOf(shape);
  const edges = edgesOf(shape);
  // 꼭짓점에 정확히 닿으면 그 꼭짓점의 자격을 따른다.
  for (let i = 0; i < shape.vertices.length; i++) {
    if (nearPoint(p, shape.vertices[i])) return { vertex: i };
  }
  // 변의 내부에 있으면 그 변의 제외 여부를 따른다.
  for (const edge of edges) {
    const a = shape.vertices[edge.start], b = shape.vertices[edge.end];
    if (onSegment(p, a, b)) return { edge };
  }
  if (shape.type !== "area") return {};
  // 구멍 내부는 선택 대상에서 빠진다. 구멍 경계(처마)는 위에서 이미 걸러진다.
  for (const path of paths) {
    if (path.role === "hole" && strictlyInsideRing(p, ringPoints(shape, path))) {
      return { insideHole: true, path };
    }
  }
  for (const path of paths) {
    if (path.role !== "hole" && strictlyInsideRing(p, ringPoints(shape, path))) {
      return { inside: path };
    }
  }
  return {};
}

// 독립 채택점도 원래 경계 또는 그 점을 포함하는 면의 소속을 유지한다.
export function pointPathStart(shape, point) {
  const kind = pointKind(shape, point);
  const index = kind.vertex ?? kind.edge?.start ?? kind.inside?.start;
  return pathsOf(shape).find(path => index >= path.start && index < path.end)?.start;
}

export function eligibleVertex(shape, index) {
  const n = shape?.vertices?.length ?? 0;
  if (!Number.isInteger(index) || index < 0 || index >= n) return false;
  const edges = edgesOf(shape).filter(edge => edge.start === index || edge.end === index);
  if (!edges.length) return true;
  return edges.some(edge => !edge.excluded);
}

export function containsEligible(shape, point) {
  if (!shape?.vertices?.length || !point) return false;
  const p = [point[0], point[1]];
  if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false;
  const kind = pointKind(shape, p);
  if (kind.vertex !== undefined) return eligibleVertex(shape, kind.vertex);
  if (kind.edge) return !kind.edge.excluded;
  if (kind.insideHole) return false;
  if (kind.inside) return true;
  return false;
}

function segmentIntersection(a, b, c, d) {
  const side = (p, q, r) => ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) /
    (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1);
  const sa = side(a, b, c), sb = side(a, b, d), sc = side(c, d, a), sd = side(c, d, b);
  if (((sa > eps && sb < -eps) || (sa < -eps && sb > eps)) &&
      ((sc > eps && sd < -eps) || (sc < -eps && sd > eps))) return true;
  const between = (p, q, r) => Math.min(p[0], q[0]) - eps <= r[0] && r[0] <= Math.max(p[0], q[0]) + eps &&
    Math.min(p[1], q[1]) - eps <= r[1] && r[1] <= Math.max(p[1], q[1]) + eps;
  const on = (p, q, r) => Math.abs(side(p, q, r)) <= eps && between(p, q, r);
  return on(a, b, c) || on(a, b, d) || on(c, d, a) || on(c, d, b);
}

function ringEdgesRaw(points, closed) {
  const result = [];
  const last = closed ? points.length : points.length - 1;
  for (let i = 0; i < last; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    result.push([a, b, i, (i + 1) % points.length]);
  }
  return result;
}

function validateRing(points, closed, label, offset) {
  if (points.length < (closed ? 3 : 2)) {
    return `${offset + points.length + 1}번부터 꼭짓점을 ${(closed ? 3 : 2) - points.length}개 더 지정하세요.`;
  }
  const edges = [];
  for (let i = 0; i < (closed ? points.length : points.length - 1); i++) {
    const j = (i + 1) % points.length;
    const a = points[i], b = points[j];
    const edgeLabel = `${offset + i + 1}–${offset + j + 1}번`;
    if (a[0] === b[0] && a[1] === b[1]) {
      if (a[2] === b[2]) return `${edgeLabel} 꼭짓점이 중복됩니다.`;
    } else edges.push({ a, b, label: edgeLabel });
  }
  if (!closed) return "";
  for (const [i, { a, b, label }] of edges.entries()) {
    for (let j = i + 1; j < edges.length; j++) {
      if (j === i + 1 || (i === 0 && j === edges.length - 1)) continue;
      const { a: c, b: d, label: other } = edges[j];
      if (segmentIntersection(a, b, c, d)) return `${label} 변과 ${other} 변이 교차합니다.`;
    }
  }
  const twiceArea = ringEdgesRaw(points, true)
    .reduce((sum, [a, b]) => sum + (b[0] - a[0]) * (a[1] + b[1] - 2 * points[0][1]), 0);
  if (Math.abs(twiceArea) <= eps ** 2) return `${label} 경계의 면적이 0입니다.`;
  return "";
}

function pointInOrOnRing(p, ring) {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if (onSegment(p, ring[j], ring[i]) || nearPoint(p, ring[j])) return true;
  }
  return strictlyInsideRing(p, ring);
}

function ringPairTouches(a, b) {
  for (const [p, q] of ringEdgesRaw(a, true)) {
    for (const [r, s] of ringEdgesRaw(b, true)) {
      if (segmentIntersection(p, q, r, s)) return true;
    }
  }
  return false;
}

export function validateShape(shape) {
  if (!shape) return "형상이 없습니다.";
  const type = shape.type;
  const vertices = shape.vertices ?? [];
  const closed = type === "area";
  if (!["line", "area", "point"].includes(type) || !Array.isArray(vertices) ||
      vertices.some(p => !Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])))
    return "경계 좌표를 확인하세요.";
  if (vertices.length > 24) return "꼭짓점은 24개 이하로 지정하세요.";
  if (type === "point" && vertices.length !== 1) return "점은 꼭짓점 1개가 필요합니다.";
  if (shape.paths !== undefined && (!Array.isArray(shape.paths) || !shape.paths.length ||
      shape.paths.length > 12 || shape.paths.some(p => !p))) return "경계 목록을 확인하세요.";
  const paths = pathsOf(shape);
  const n = vertices.length;
  if (!paths.length) {
    const need = type === "area" ? 3 : type === "point" ? 1 : 2;
    return `${n + 1}번부터 꼭짓점을 ${need - n}개 더 지정하세요.`;
  }
  if (shape.paths !== undefined) {
    let last = -1;
    for (const path of shape.paths) {
      if (!Number.isInteger(path.start) || path.start < 0 || path.start >= n || path.start <= last)
        return "경로 시작 번호가 올바르지 않습니다.";
      if (last < 0 ? path.role !== "outer" : !["hole", "part"].includes(path.role))
        return "경로 역할이 올바르지 않습니다.";
      if (!closed && path.role === "hole") return "선에는 구멍을 둘 수 없습니다.";
      last = path.start;
    }
    if (paths[0].start !== 0) return "첫 경로는 1번 꼭짓점에서 시작하세요.";
  }
  if (shape.excludedEdges !== undefined) {
    const list = shape.excludedEdges;
    if (!Array.isArray(list) || list.length > n || new Set(list).size !== list.length ||
        list.some(i => !edgesOf(shape).some(e => e.start === i))) return "제외할 변 번호를 확인하세요.";
  }
  if (type === "point") return "";
  const rings = [];
  for (const [i, path] of paths.entries()) {
    const points = vertices.slice(path.start, path.end);
    const label = `${path.start + 1}–${path.end}번`;
    const error = validateRing(points, closed, label, path.start);
    if (error) return error;
    rings.push({ path, points, label });
  }
  if (!closed) return "";
  // 서로 다른 경계는 만나거나 교차하지 않아야 한다. 구멍은 바로 앞 영역 안에만 둔다.
  for (let i = 0; i < rings.length; i++) {
    for (let j = i + 1; j < rings.length; j++) {
      if (ringPairTouches(rings[i].points, rings[j].points)) {
        return `${rings[i].label} 변과 ${rings[j].label} 변이 교차하거나 접촉합니다.`;
      }
    }
  }
  let owner;
  for (const [i, ring] of rings.entries()) {
    if (ring.path.role !== "hole") { owner = ring; continue; }
    if (!owner) return `${ring.label} 구멍 앞에 바깥 경계가 없습니다.`;
    for (const p of ring.points) {
      if (!strictlyInsideRing([p[0], p[1]], owner.points)) {
        return `${ring.label} 구멍이 바깥 경계 밖이나 경계에 닿습니다.`;
      }
    }
    for (let j = 0; j < i; j++) {
      const other = rings[j];
      if (other.path.role === "hole" && (pointInOrOnRing(ring.points[0], other.points) ||
          pointInOrOnRing(other.points[0], ring.points))) {
        return `${ring.label} 구멍이 다른 구멍 안에 중첩됩니다.`;
      }
      if (other.path.role !== "hole" && other !== owner &&
          pointInOrOnRing([ring.points[0][0], ring.points[0][1]], other.points)) {
        return `${ring.label} 구멍이 다른 영역 안에 중첩됩니다.`;
      }
    }
  }
  // 서로 다른 바깥/부분 영역은 중첩될 수 없다.
  for (let i = 0; i < rings.length; i++) {
    if (rings[i].path.role === "hole") continue;
    for (let j = i + 1; j < rings.length; j++) {
      if (rings[j].path.role === "hole") continue;
      if (pointInOrOnRing([rings[j].points[0][0], rings[j].points[0][1]], rings[i].points) ||
          pointInOrOnRing([rings[i].points[0][0], rings[i].points[0][1]], rings[j].points)) {
        return `${rings[i].label} 영역과 ${rings[j].label} 영역이 중첩됩니다.`;
      }
    }
  }
  return "";
}

export { validateShape as boundaryError };
