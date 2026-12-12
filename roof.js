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

// 목표점은 제외하고 같은 건물의 더 가까운 벽까지 검사.
export function obstruction([x, y], eye, [tx, ty, top], blocks, margin = 0) {
  const dx = tx - x, dy = ty - y;
  if (!Number.isFinite(top)) return "자료 부족 · 기준점 높이 없음";
  const distance = Math.hypot(dx, dy);
  if (!distance) return "자료 부족 · 기준점 높이 없음";
  return trace(x, y, eye, dx / distance, dy / distance, (top - eye) / distance, distance - margin, blocks);
}

// 경도가 일정한 진북 방향을 RD 격자 북쪽 기준으로 환산.
const north = Math.atan2(-lonY, lonX);
const rad = Math.PI / 180;
export function skyObstruction([x, y], eye, azimuth, altitude, blocks, limit = Infinity, contact) {
  if (![azimuth, altitude].every(Number.isFinite) || Math.abs(altitude) > 90)
    return "자료 부족 · 천체 높이 없음";
  const bearing = azimuth * rad + north;
  return trace(x, y, eye, Math.sin(bearing), Math.cos(bearing), Math.tan(altitude * rad), limit, blocks, contact);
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

function* walls(x, y, dx, dy, limit, blocks, contact) {
  for (const { id, ring } of blocks) {
    for (const [i, [a, b, h]] of ring.entries()) {
      const [c, d, k] = ring[(i + 1) % ring.length];
      const sideA = dx * (b - y) - dy * (a - x);
      const sideB = dx * (d - y) - dy * (c - x);
      for (const u of crossings(sideA, sideB)) {
        const distance = dx * (a - x + u * (c - a)) + dy * (b - y + u * (d - b));
        if (distance <= eps || distance >= limit - eps) continue;
        if (!Number.isFinite(h) || !Number.isFinite(k)) yield { id, distance };
        else {
          yield { id, distance, top: h + u * (k - h),
            selected: contact && onEdge(contact, a, b, h, c, d, k) };
        }
      }
    }
  }
}

function trace(x, y, eye, dx, dy, slope, limit, blocks, contact) {
  if (!Number.isFinite(eye)) return "자료 부족 · 카메라 높이 없음";
  let missing;
  for (const { id, distance, top, selected } of walls(x, y, dx, dy, limit, blocks, contact)) {
    if (top === undefined) missing ??= id;
    else if (!selected && eye + distance * slope <= top + eps) return `건물 가림 · ${id}`;
  }
  return missing != null ? `자료 부족 · ${missing} 높이 없음` : "표본 건물 통과";
}

export function roofBlocker(site, azimuth, altitude) {
  const [x, y] = localPoint(site.lat, site.lon);
  const bearing = azimuth * rad + north;
  const { latitude, longitude, z } = site.point;
  const contact = [...localPoint(latitude, longitude), z];
  const hits = [...walls(x, y, Math.sin(bearing), Math.cos(bearing), Infinity, buildings, contact)];
  const slope = Math.tan(altitude * rad);
  const hit = hits.sort((a, b) => a.distance - b.distance)
    .find(w => w.top === undefined || site.eye + w.distance * slope <= w.top + eps);
  if (!hit) return "표본 건물 통과";
  if (hit.top === undefined) return `${hit.id} 높이 미확인`;
  return `${hit.selected ? "선택한 전경" : "다른 벽"} 가림 · ${hit.id}`;
}

// 가까운 처마보다 높은 부분만 뒤에서 드러난다. 높이 없는 벽 너머는 그리지 않는다.
export function roofEdges([x, y], eye, azimuth, blocks = buildings) {
  const bearing = azimuth * rad + north;
  const hits = [...walls(x, y, Math.sin(bearing), Math.cos(bearing), Infinity, blocks)];
  hits.sort((a, b) => a.distance - b.distance);
  const edges = [];
  for (const { distance, top } of hits) {
    if (top === undefined) return { edges, missing: true };
    const alt = Math.atan2(top - eye, distance) / rad;
    if (!edges.length || alt > edges.at(-1)) edges.push(alt);
  }
  return { edges };
}
