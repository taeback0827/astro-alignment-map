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

const GSI_DATUM = "국토지리원 표고 (標高)";
const GSI_TERMS = "국토지리원 콘텐츠 이용약관(PDL 1.0) · 출처·가공 표시";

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
      note: "항공 레이저 5 m 격자. 수평 좌표 JGD2011, 높이는 표고(標高) m. 제공되지 않은 타일은 Z11로 대체하며 구간과 간격을 표시한다.",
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
      note: "DEM10B 10 m 원자료를 Z11 격자로 평균. 후지산 위도에서 격자 간격 약 62 m. 수평 좌표 JGD2011, 높이는 표고(標高) m.",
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

export function covers(source, lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const coverage = source?.coverage;
  if (typeof coverage === "function") return !!coverage(lat, lon);
  if (Array.isArray(coverage?.regions)) {
    const regions = coverage.regions;
    for (let i = 0; i < regions.length; i++) {
      const box = regions[i];
      if (lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3]) return true;
    }
    return false;
  }
  const bounds = Array.isArray(coverage) ? coverage : coverage?.bounds;
  return Array.isArray(bounds) && bounds.length === 4 &&
    lon >= bounds[0] && lon <= bounds[2] && lat >= bounds[1] && lat <= bounds[3];
}

export function metres(value, unit) {
  if (!Number.isFinite(value)) return NaN;
  return unit === "m" ? value : unit === "cm" ? value / 100 : unit === "ft" ? value * 0.3048 : NaN;
}

// 기준 자료와 같은 지점을 측량한 원시 높이 쌍만 비교. 잔차로 지형을 보정하지 않는다.
function verticalRecord(source, base) {
  if (!completeSource(source) || !completeSource(base) || !knownText(base.id) || base.reference !== "absolute" ||
      !Number.isFinite(metres(1, base.unit)) || !knownText(source.datum) ||
      !Number.isFinite(metres(1, source.unit)) || source.kind !== base.kind) return null;
  const record = { datum: source.datum, unit: source.unit, reference: source.reference };
  if (source.datum !== base.datum) {
    const model = source.geoid;
    if (source.reference !== "ellipsoid" || !knownText(model?.name) ||
        model.from !== source.datum || model.to !== base.datum ||
        !Number.isFinite(model.heightM) || !validBox(model.bounds)) return null;
    record.geoid = { ...model, bounds: [...model.bounds] };
  } else if (source.reference !== "absolute" || source.geoid) return null;
  if (source === base) return record;
  const seam = source.seam;
  if (seam?.base !== base.id || !knownText(seam.basis) || !Number.isFinite(seam.toleranceM) ||
      seam.toleranceM < 0 || !Array.isArray(seam.points) || !seam.points.length) return null;
  const residualsM = [];
  for (const point of seam.points) {
    if (!point || !covers(base, point.lat, point.lon) || !covers(source, point.lat, point.lon) ||
        (record.geoid && !covers({ coverage: record.geoid.bounds }, point.lat, point.lon))) return null;
    const residual = metres(point.value, source.unit) - (record.geoid?.heightM ?? 0) -
      metres(point.baseValue, base.unit);
    if (!Number.isFinite(residual) || Math.abs(residual) > seam.toleranceM) return null;
    residualsM.push(residual);
  }
  record.seam = { base: base.id, toleranceM: seam.toleranceM, basis: seam.basis, residualsM };
  return record;
}

// 기존 단일 기준 공급처의 타일 계약은 절대 표고 m. 혼합 자료는 기준 자료를 명시한다.
export function verticalProvider(provider) {
  if (!provider?.sources?.length) return provider;
  const sources = provider.sources;
  if (provider.verticalBase === undefined &&
      !sources.some(s => s.unit !== undefined || s.reference !== undefined || s.geoid || s.seam)) return provider;
  const bases = sources.filter(s => s.id === provider.verticalBase && (!s.provider || s.provider === provider.id));
  const base = bases.length === 1 ? bases[0] : null;
  return { ...provider, sources: sources.map(source => {
    const vertical = verticalRecord(source, base);
    if (!vertical) return { ...source, datum: null };
    const bounds = vertical.geoid?.bounds;
    const coverage = bounds ? (lat, lon) => covers(source, lat, lon) && covers({ coverage: bounds }, lat, lon)
      : source.coverage;
    return { ...source, coverage, datum: base.datum, unit: "m", reference: "absolute", vertical,
      readTile: typeof source.readTile === "function" ? source.readTile.bind(source) : undefined };
  }) };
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
      ...(source.vertical && { vertical: source.vertical }),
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

function sectionSummary(item) {
  const sections = item.sections?.length ? item.sections : item.section ? [item.section] : [];
  if (!sections.length) return "";
  const listed = sections.length <= 2 ? sections.join(", ")
    : `${sections.slice(0, 2).join(", ")} 외 ${sections.length - 2}구간`;
  return ` ${listed}`;
}

function selectionParts(selection) {
  const parts = [];
  const source = selection.source;
  for (const fallback of selection.fallbacks ?? []) {
    const why = fallback.reason === "coverage"
      ? `${fallback.from.name} ${fallback.from.spacing} 범위 밖`
      : `${fallback.from.name} 자료 없음`;
    const lead = source && source.id === fallback.to.id
      ? `${fallback.to.name} ${fallback.to.spacing} 대체`
      : `${fallback.to.name} ${fallback.to.spacing} 일부 구간 대체`;
    parts.push(`${lead} (${why}${sectionSummary(fallback)}; ${fallback.from.spacing} → ${fallback.to.spacing})`);
  }
  for (const item of selection.blocked ?? []) {
    parts.push(`일부 구간 수직 기준·지면 구분 불일치로 대체 보류 (${item.from.name} → ${item.to.name}${sectionSummary(item)})`);
  }
  for (const item of selection.provisional ?? []) {
    parts.push(`${item.from.name} ${item.from.spacing} 확인 한도로 일부 구간 ${item.to.name} ${item.to.spacing} 잠정 사용${sectionSummary(item)}`);
  }
  return parts;
}

// 화면과 검사 로그에 쓰는 짧은 출처 설명. 실제로 고른 자료의 간격과 종류를 그대로 적는다.
export function terrainSourceText(height) {
  const selection = height?.selection;
  if (!selection) return "";
  const { status, source } = selection;
  if (status === "unsupported") return "지원 구역 밖";
  if (status === "temporary") return `${source ? source.name + " · " : ""}일시적 요청 실패`;
  if (status === "unconfirmed") return "출처·수직 기준 미확인";
  if (status === "incompatible") return "수직 기준·지면 구분 불일치";
  if (status === "missing") return "자료 없음";
  if (!source) return "";
  const head = `${source.providerName} ${source.name} (${source.spacing} · ${source.kindLabel})`;
  const parts = selectionParts(selection);
  return parts.length ? `${head} · ${parts.join(" · ")}` : head;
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
  return [...parts, ...selectionParts(selection)].join(" · ");
}
