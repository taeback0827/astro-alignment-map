// 표고 원자료의 공급처·지원 범위·원본 간격·지면/표면·수직 기준·갱신·이용 조건.
// 확인된 자료만 연결하고, 선택과 자동 대체는 이 파일의 규칙 안에서만 한다.
// 일본 주요 섬을 덮는 거친 지원 구역. 실제 타일 제공 여부는 타일 응답으로 따로 확인한다.
const japanRegions = Object.freeze([
  Object.freeze([139.5, 41.2, 146.0, 45.8]),
  Object.freeze([136.0, 38.0, 142.0, 41.5]),
  Object.freeze([132.5, 36.0, 142.0, 38.0]),
  Object.freeze([130.8, 34.0, 142.0, 36.0]),
  Object.freeze([132.0, 32.6, 134.8, 34.4]),
  Object.freeze([129.9, 30.8, 132.2, 34.0]),
  Object.freeze([127.0, 26.0, 128.5, 27.2]),
]);
const japanCoverage = Object.freeze({ regions: japanRegions, name: "일본" });

const GSI_DATUM = "국토지리원 표고 (JGD2011)";
const GSI_TERMS = "국토지리원 콘텐츠 이용약관 · 출처 표시";

export const gsiProvider = Object.freeze({
  id: "gsi",
  name: "일본 국토지리원",
  sources: Object.freeze([
    Object.freeze({
      id: "gsi-dem5a",
      provider: "gsi",
      providerName: "일본 국토지리원",
      name: "DEM5A",
      label: "DEM5A 5 m",
      spacingM: 5,
      kind: "ground",
      kindLabel: "지면",
      datum: GSI_DATUM,
      updated: "PNG 타일 계속 갱신 (2026-03 확인)",
      terms: GSI_TERMS,
      coverage: japanCoverage,
      zoom: 15,
      format: "gsi-png",
      url: "https://cyberjapandata.gsi.go.jp/xyz/dem5a_png",
      tileExt: "png",
      note: "항공 레이저 5 m 격자. 제공되지 않은 타일은 Z11로 대체하며 구간과 간격을 표시한다.",
    }),
    Object.freeze({
      id: "gsi-dem-z11",
      provider: "gsi",
      providerName: "일본 국토지리원",
      name: "Z11",
      label: "국토지리원 Z11 약 60 m",
      spacingM: 60,
      approxSpacing: true,
      kind: "ground",
      kindLabel: "지면",
      datum: GSI_DATUM,
      updated: "텍스트 타일 2024-10 갱신 중지",
      terms: GSI_TERMS,
      coverage: japanCoverage,
      zoom: 11,
      format: "gsi-text",
      url: "https://cyberjapandata.gsi.go.jp/xyz/dem",
      tileExt: "txt",
      note: "DEM10B 10 m 원자료를 Z11 격자로 평균. 후지산 위도에서 격자 간격 약 62 m.",
    }),
  ]),
});

export const terrainProviders = Object.freeze([gsiProvider]);

export function spacingText(source) {
  if (!source) return "";
  const m = Number.isInteger(source.spacingM) ? source.spacingM : Number(source.spacingM.toFixed(1));
  return source.approxSpacing ? `약 ${m} m` : `${m} m`;
}

function validBox(box) {
  return Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) &&
    box[0] <= box[2] && box[1] <= box[3];
}

function validCoverage(coverage) {
  if (typeof coverage === "function") return true;
  if (Array.isArray(coverage)) return validBox(coverage);
  if (Array.isArray(coverage?.regions)) return coverage.regions.length > 0 && coverage.regions.every(validBox);
  return validBox(coverage?.bounds);
}

function knownText(value) {
  return typeof value === "string" && value.trim() !== "" && !/^(unknown|미확인)$/i.test(value.trim());
}

// 지원 구역·원본 간격·지면/표면·수직 기준·갱신 시점·이용 조건이 모두 확인된 자료만 쓴다.
export function completeSource(source) {
  return !!source && Number.isFinite(source.spacingM) && source.spacingM > 0 &&
    (source.kind === "ground" || source.kind === "surface") &&
    knownText(source.datum) && knownText(source.updated) && knownText(source.terms) &&
    validCoverage(source.coverage) &&
    Number.isFinite(source.zoom) && source.zoom >= 0 && source.zoom <= 22 &&
    (source.format || typeof source.readTile === "function");
}

function inBox([west, south, east, north], lat, lon) {
  return lon >= west && lon <= east && lat >= south && lat <= north;
}

export function covers(source, lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const coverage = source?.coverage;
  if (typeof coverage === "function") return !!coverage(lat, lon);
  if (Array.isArray(coverage?.regions)) return coverage.regions.some(box => inBox(box, lat, lon));
  const bounds = Array.isArray(coverage) ? coverage : coverage?.bounds;
  return Array.isArray(bounds) && bounds.length === 4 && inBox(bounds, lat, lon);
}

export function compatible(finer, coarser) {
  return !!finer && !!coarser && finer.datum === coarser.datum && finer.kind === coarser.kind;
}

const summaries = new WeakMap();
export function summary(source) {
  if (!source) return null;
  if (!summaries.has(source)) {
    const coverage = source.coverage;
    const bounds = Array.isArray(coverage) ? coverage : coverage?.bounds;
    const regions = Array.isArray(coverage?.regions) ? coverage.regions.map(box => [...box]) : null;
    summaries.set(source, Object.freeze({
      id: source.id,
      provider: source.provider ?? "",
      providerName: source.providerName ?? source.provider ?? "공급처",
      name: source.name ?? source.id,
      label: source.label ?? source.name ?? source.id,
      spacingM: source.spacingM,
      spacing: spacingText(source),
      kind: source.kind,
      kindLabel: source.kindLabel ?? (source.kind === "surface" ? "표면" : "지면"),
      datum: source.datum,
      updated: source.updated,
      terms: source.terms,
      note: source.note ?? "",
      coverage: regions ? { regions, name: coverage?.name ?? "" }
        : bounds ? { bounds: [...bounds], name: coverage?.name ?? coverage?.bounds?.name ?? "" } : null,
    }));
  }
  return summaries.get(source);
}

// 점을 포함하는 공급처를 원본 간격이 촘촘한 순으로 늘어놓는다. 같은 간격이면 등록 순서.
export function rankProviders(providers, lat, lon) {
  const groups = [];
  const rejected = [];
  for (const [index, provider] of (providers ?? []).entries()) {
    const sources = (provider?.sources ?? []).filter(source => !source.provider || source.provider === provider.id);
    const covering = [];
    for (const source of sources) {
      if (!covers(source, lat, lon)) continue;
      if (!completeSource(source)) {
        rejected.push(source);
        continue;
      }
      covering.push(source);
    }
    if (!covering.length) continue;
    covering.sort((a, b) => a.spacingM - b.spacingM);
    groups.push({ provider, chain: covering, index });
  }
  groups.sort((a, b) => a.chain[0].spacingM - b.chain[0].spacingM || a.index - b.index);
  return { groups, rejected };
}

// 선택한 자료보다 촘촘한 같은 공급처 자료가 이 지점을 지원하지 않으면 범위 밖 자동 대체로 기록한다.
// 수직 기준이나 지면/표면 구분이 다르면 자동 대체하지 않고 보류 사유로 돌려준다.
export function coverageFallback(provider, selected) {
  const finer = (provider?.sources ?? [])
    .filter(source => source !== selected && completeSource(source) && source.spacingM < selected.spacingM)
    .sort((a, b) => a.spacingM - b.spacingM);
  if (!finer.length) return { fallback: null, incompatible: null };
  const from = finer[0];
  if (!compatible(from, selected)) return { fallback: null, incompatible: from };
  return { fallback: { from, to: selected, reason: "coverage", section: "선택 구역" }, incompatible: null };
}

export function fallbackText(fallback) {
  if (!fallback) return "";
  const from = fallback.from, to = fallback.to;
  const why = fallback.reason === "coverage"
    ? `${from.name} ${spacingText(from)} 범위 밖`
    : `${from.name} 자료 없음`;
  const where = fallback.section ? ` (${fallback.section})` : "";
  return `${why}${where} → ${to.name} ${spacingText(to)} 대체 · ${spacingText(from)} → ${spacingText(to)}`;
}

// 화면과 검사 로그에 쓰는 짧은 출처 설명. 실제로 고른 자료의 간격과 종류를 그대로 적는다.
export function terrainSourceText(height) {
  const selection = height?.selection;
  if (!selection) return "";
  const { status, source, fallback } = selection;
  if (status === "unsupported") return "지원 구역 밖";
  if (status === "temporary") return `${source ? source.name + " · " : ""}일시적 요청 실패`;
  if (status === "unconfirmed") return "출처·수직 기준 미확인";
  if (status === "incompatible") return "수직 기준·지면 구분 불일치";
  if (status === "missing") return "자료 없음";
  if (status === "fallback" && fallback) {
    return `${source.providerName} ${source.name} ${source.spacing} 대체 (${fallback.reason === "coverage" ? "범위 밖" : "자료 없음"}: ${fallback.from.name} ${fallback.from.spacing} → ${fallback.to.name} ${fallback.to.spacing})`;
  }
  return source ? `${source.providerName} ${source.name} (${source.spacing} · ${source.kindLabel})` : "";
}

export function terrainSourceDetail(height) {
  const selection = height?.selection;
  if (!selection) return "";
  if (["unsupported", "unconfirmed", "incompatible", "missing", "temporary"].includes(selection.status)) {
    return terrainSourceText(height);
  }
  const source = selection.source;
  if (!source) return "";
  const parts = [`${source.providerName} ${source.name}`, source.spacing, source.kindLabel, source.datum];
  if (source.updated) parts.push(`갱신 ${source.updated}`);
  if (selection.fallback) parts.push(fallbackText(selection.fallback));
  return parts.join(" · ");
}
