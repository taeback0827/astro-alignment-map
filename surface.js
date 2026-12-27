import { rayPosition } from "./alignment.js";

const earth = 6371000, rad = Math.PI / 180;

export function readSurface(text) {
  if (!text.trim()) return [];
  const lines = text.trim().split(/\r?\n/);
  if (lines.length > 500) throw Error("한 번에 500개까지 입력하세요.");
  return lines.map((row, i) => {
    const fields = row.split(",").map(s => s.trim());
    const [lat, lon, width, value] = fields.slice(0, 4).map(Number);
    const kind = fields[4]?.toUpperCase();
    if (fields.length !== 5 || !fields.slice(0, 4).every(s => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) ||
        !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && width > 0 && width <= 1000) ||
        !(kind === "DSM" && value >= -500 && value <= 10000 || kind === "CHM" && value >= 0 && value <= 150))
      throw Error(`${i + 1}행의 좌표·직경·높이·유형을 확인하세요. 직경은 0 초과 1000 m 이하, DSM은 −500~10000 m, CHM은 0~150 m입니다.`);
    return { lat, lon, width, value, kind };
  });
}

// 대권에 수직 투영한 거리와 횡단 거리로 원형 표본의 진입·이탈점 계산
function span(site, az, limit, cell) {
  const a = site.lat * rad, b = cell.lat * rad, d = (cell.lon - site.lon) * rad;
  const east = Math.cos(b) * Math.sin(d);
  const north = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d);
  const up = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(d);
  const cross = east * Math.cos(az) - north * Math.sin(az);
  const radius = cell.width / (2 * earth);
  if (Math.abs(cross) > Math.sin(radius)) return;
  const along = earth * Math.atan2(east * Math.sin(az) + north * Math.cos(az), up);
  const half = earth * Math.asin(Math.sqrt((Math.sin(radius) ** 2 - cross ** 2) / (1 - cross ** 2)));
  const start = Math.max(0, along - half), end = Math.min(limit, along + half);
  if (end >= start && start < limit && end > 0) return { start, end };
}

export function surfaceRay(site, { az, alt, limit }, cells, roof) {
  const hits = [], spans = [], gaps = [];
  const slope = Math.tan(alt * rad);
  let missing = 0;
  for (const cell of cells) {
    const range = span(site, az * rad, limit, cell);
    if (!range) continue;
    const { start, end } = range;
    const canopy = cell.kind === "CHM";
    const ground = canopy ? (site.height.existing ?? site.height)(cell.lat, cell.lon) : 0;
    if (!Number.isFinite(ground)) {
      missing++;
      continue;
    }
    const top = ground + cell.value;
    spans.push(range);
    if (canopy && cell.value === 0) continue;
    const distance = Math.max(start, Math.min(end, -earth * Math.atan(slope)));
    const angle = distance / earth;
    const scale = Math.cos(angle) - slope * Math.sin(angle);
    if (scale <= 0) continue;
    const line = (earth + site.eye) / scale - earth;
    if (line > top + 1e-7) continue;
    const overlap = roof && roof.distance >= start && roof.distance <= end;
    hits.push({ ...range, top, line, distance, ...rayPosition(site, az * rad, angle),
      kind: cell.kind, roofId: overlap ? roof.id : undefined });
  }
  let until = 0;
  for (const { start, end } of spans.sort((a, b) => a.start - b.start)) {
    if (start > until + 1e-6) gaps.push([until, start]);
    until = Math.max(until, end);
  }
  if (until < limit) gaps.push([until, limit]);
  return { hits: hits.sort((a, b) => a.distance - b.distance), gaps, missing, sampled: spans.length > 0 };
}
