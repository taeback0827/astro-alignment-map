import { chordPoint, displacement } from "./alignment.mjs";
import { alignment, viewpoint } from "./alignment.js";

export const EDGE_M = 1e-6;
export const CENTER_M = 1e-6;
export const MAX_RING_RADIUS_M = 12_000_000;
const RING_BEARINGS = Array.from({ length: 8 }, (_, i) => i*45);
const PARTIAL = "기본 범위 통과 · 원거리 지형 미확인";
const CLASS_ORDER = ["통과",PARTIAL,"전경 가림","천체 가림","지형 가림","건물 가림","자료 부족","미검사","구도 밖","검사 실패"];

// 정확도 반경 안의 기존 표본. 경계 포함, 중심과 중복 좌표 제외.
export function radiusSites(ll, accuracy, sites = []) {
  if (!Number.isFinite(accuracy) || !(accuracy > 0) || !Array.isArray(sites)) return [];
  const seen = new Set();
  const result = [];
  for (const [index, site] of sites.entries()) {
    if (!site || !Number.isFinite(site.lat) || !Number.isFinite(site.lon)) continue;
    const key = `${site.lat},${site.lon}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const metres = displacement(ll, [site.lat, site.lon]).metres;
    if (!Number.isFinite(metres) || metres <= CENTER_M || metres > accuracy + EDGE_M) continue;
    result.push({ lat: site.lat, lon: site.lon, index, metres });
  }
  return result;
}

// 원주 여덟 방향도 같은 WGS84 직선거리 기준으로 만든다.
export function ringPoints(ll, accuracy) {
  if (!Number.isFinite(accuracy) || !(accuracy > 0) || accuracy > MAX_RING_RADIUS_M) return [];
  const points = [];
  for (const bearing of RING_BEARINGS) {
    const point = chordPoint(ll, bearing, accuracy);
    if (!point) return [];
    points.push({ lat: point[0], lon: point[1], bearing });
  }
  return points;
}

export function fieldProbes(ll, accuracy, sites = []) {
  const inside = radiusSites(ll, accuracy, sites);
  const ring = ringPoints(ll, accuracy);
  const expectedRing = Number.isFinite(accuracy) && accuracy > 0;
  const probes = inside.map(({ lat, lon, index }) => ({ lat, lon, kind: "site", index }));
  // 원주와 기존 표본이 같은 자리면 기존 표본 하나로 센다.
  for (const { lat, lon, bearing } of ring) {
    if (inside.some(site => displacement([lat, lon], [site.lat, site.lon]).metres <= EDGE_M)) continue;
    probes.push({ lat, lon, kind: "ring", bearing });
  }
  return {
    ll: [ll[0], ll[1]],
    accuracy,
    sites: inside,
    ring,
    probes,
    total: probes.length,
    ringSkipped: expectedRing && ring.length !== 8,
  };
}

export function nearby({ ll, accuracy }, sites = []) {
  return fieldProbes(ll, accuracy, sites).probes.map(({ lat, lon }) => [lat, lon]);
}

export function evaluateGeometry(context, ll) {
  const matched = Boolean(context.model.matches(context.row.sky, ll));
  return { matched, state: matched ? "일치" : "구도 밖" };
}

export function evaluateTerrain(context, ll, time, height, tripod) {
  const site = viewpoint(context.terrainPlan, ll[0], ll[1], height, tripod);
  const result = alignment(context.terrainPlan, site, time);
  const [symbol, style, state] = context.sampleVerdict(site, result);
  return { symbol, style, state, error: result.error, result, eye: site.eye };
}

export function evaluateField(context, ll, time, height, tripod) {
  const geometry = evaluateGeometry(context, ll);
  const terrain = height ? evaluateTerrain(context, ll, time, height, tripod) : null;
  return { geometry, terrain };
}

function terrainLabel(style, state) {
  if (style === "passed") return "통과";
  if (style === "partial") return PARTIAL;
  if (style === "blocked") {
    if (state?.includes("천체")) return "천체 가림";
    if (state?.includes("전경")) return "전경 가림";
    return "지형 가림";
  }
  if (style === "building") return "건물 가림";
  if (style === "missing") return "자료 부족";
  if (style === "unchecked") return "미검사";
  if (style === "outside") return "구도 밖";
  return "검사 실패";
}

// 중심과 주변 표본을 각각 격리해 계산하고 판정 종류별 개수만 반환한다.
export function summarizeField(context, { ll, time, height, tripod = 1.6, probes = [] }) {
  const center = { geometry: null, terrain: null, failed: false };
  try {
    center.geometry = evaluateGeometry(context, ll);
  } catch {
    center.geometry = { matched: null, state: "계산 실패" };
    center.failed = true;
  }
  if (height) {
    try {
      center.terrain = evaluateTerrain(context, ll, time, height, tripod);
    } catch {
      center.terrain = { symbol: "!", style: "failed", state: "검사 실패" };
      center.failed = true;
    }
  }
  const geometry = { matched: 0, outside: 0, failed: 0 };
  const terrain = height
    ? { passed: 0, partial: 0, blocked: 0, building: 0, missing: 0, unchecked: 0, outside: 0, failed: 0 }
    : null;
  const terrainClasses = height ? Object.create(null) : null;
  for (const probe of probes) {
    const point = Array.isArray(probe) ? probe : [probe.lat, probe.lon];
    try {
      const result = evaluateGeometry(context, point);
      if (result.matched) geometry.matched++;
      else geometry.outside++;
    } catch {
      geometry.failed++;
    }
    if (!terrain) continue;
    try {
      const result = evaluateTerrain(context, point, time, height, tripod);
      if (result.style in terrain) terrain[result.style]++;
      else terrain.failed++;
      const label = terrainLabel(result.style, result.state);
      terrainClasses[label] = (terrainClasses[label] || 0) + 1;
    } catch {
      terrain.failed++;
      terrainClasses["검사 실패"] = (terrainClasses["검사 실패"] || 0) + 1;
    }
  }
  const labels = CLASS_ORDER.filter(label => terrainClasses?.[label]);
  return {
    center,
    total: probes.length,
    geometry,
    terrain,
    terrainClasses,
    terrainLabels: labels,
  };
}
