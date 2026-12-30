import { centerLimits, centerMatches, equatorial, foregroundAngles, framing, inDirection } from "./alignment.mjs";
import { planetFor } from "./planets.mjs";
import { buildingRay } from "./roof.js";
import { decodeGsiTerrain, decodeTerrain } from "./terrain-png.js";
import { fujiBuildings } from "./fuji-buildings.js";
import boundaryCells from "./examples/fuji/edge.js";
import { compatible, completeSource, covers, rankProviders, spacingText, summary, terrainProviders, verticalProvider, metres } from "./terrain-sources.js";

const rad = Math.PI / 180;
const earth = 6371000;

// 한 셀의 동서 단면. 판정이 확정된 이웃 표본 사이에서만 경계를 좁힌다.
export function refineRow(evaluate) {
  const points = [], matches = [], unchecked = [], boundaries = [];
  let previous;
  for (let east = 0; east <= 250; east += 10) {
    const { state, error, uncertain, location } = evaluate(east);
    const unknown = state === "자료 부족" || state === "반경 밖";
    const match = error !== undefined;
    points.push({ east, state, match, unknown, uncertain, location });
    if (unknown) unchecked.push(east);
    if (match) matches.push(east);
    if (!unknown && previous !== undefined && previous !== match) boundaries.push([east - 10, east]);
    previous = unknown ? undefined : match;
  }
  return { points, matches, unchecked, boundaries };
}

// 국토지리원 표고 타일: 북서쪽부터 256행, 단위 m. e만 원자료 결측이다.
function parseTile(text) {
  const rows = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (rows.length !== 256) return;
  const cells = new Float64Array(256 * 256);
  let index = 0;
  for (const row of rows) {
    const values = row.split(",");
    if (values.length !== 256) return;
    for (const value of values) {
      if (value === "e") cells[index++] = NaN;
      else {
        if (!/^-?\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) return;
        cells[index++] = Number(value);
      }
    }
  }
  return cells;
}

export function pixel(lat, lon, zoom = 11) {
  const width = 256 * 2 ** zoom;
  return [
    Math.floor((lon + 180) / 360 * width),
    Math.floor((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) * width / 2),
  ];
}

export function cellCenter(x, y, zoom) {
  const width = 256 * 2 ** zoom;
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / width))) / rad;
  const longitude = (x + .5) * 360 / width - 180;
  return { latitude: +latitude.toFixed(7), longitude: +longitude.toFixed(7) };
}

// 앞 능선을 다시 고를 때 가림이 가장 컸던 칸을 후보로만 사용
export function blockingCell(site) {
  if (!(site.trace?.blocker > 0) || site.trace.state !== "가림") return;
  const {lat,lon} = rayPosition(site,site.terrainAz * rad,site.trace.blocker / earth);
  return cellCenter(...pixel(lat,lon,site.height.zoom), site.height.zoom);
}

const tileCache = new Map();
const sources = { 5: "DEM5A", 10: "DEM10B" };
const meters = word => word & 255 ? (word >> 8) / 10 : undefined;

// ZIP별 캐시. 일반 조회와 시선 검사가 같은 RGB 바이트를 사용한다.
// 영역과 일부만 겹쳐 배포 ZIP에서 제외된 칸. v1 원본의 유효한 표고는 덮지 않는다.
export async function decodeFujiTile(bytes, col, row, signal) {
  const rgb = await decodeTerrain(bytes, signal);
  for (const run of boundaryCells[col + "/" + row] ?? []) {
    let i = run[0] * 3;
    for (let j=2; j<run.length; j++, i+=run[1]*3) {
      if (rgb[i+2] !== 0) continue;
      const dm = run[j] % 50000;
      rgb[i] = dm >> 8;
      rgb[i+1] = dm & 255;
      rgb[i+2] = run[j] < 50000 ? 5 : 10;
    }
  }
  return rgb;
}

async function packedTerrain(lat, lon, pack, signal) {
  const { zoom, tile_size: size } = pack.manifest.terrain;
  if (zoom !== 15 || size !== 256) throw new Error("Z15 표고 격자 형식 오류");
  const width = 256 * 2 ** zoom;
  const tiles = new Map(), needed = new Set(), issues = new Set();
  let current, active, loading;
  function wordAt(x, y) {
    if (!(x >= 0 && x < width && y >= 0 && y < width)) return 0;
    const key = (y >> 8) * 32768 + (x >> 8);
    if (key !== current) {
      current = key;
      active = tiles.get(key);
      if (active === undefined) needed.add(key);
    }
    if (!active) return 0;
    const i = ((y & 255) * 256 + (x & 255)) * 3;
    return active[i] << 16 | active[i + 1] << 8 | active[i + 2];
  }
  const height = (a, b) => meters(wordAt(...pixel(a, b, zoom)));
  height.zoom = zoom;
  height.wordAt = wordAt;
  height.cachedElevation = (x, y) => tiles.has((y >> 8) * 32768 + (x >> 8))
    ? meters(wordAt(x, y)) : undefined;
  // 직전에 조회한 타일이 ZIP에 없다고 확인된 상태
  height.absent = () => active === null;
  // 사진을 그리기 전 같은 대권을 타일 단위로 먼저 순회
  height.queueRays = (site, azimuths, limitM = skyLimit(site)) => {
    const queue = (start, stop, x, y) => wordAt(x * size, y * size);
    for (const az of azimuths) walkCells(site, az, limitM, queue, zoom - 8);
    return needed.size > 0 || !!loading;
  };
  height.sourceAt = (a, b) => sources[wordAt(...pixel(a, b, zoom)) & 255];
  height.cellAt = (a, b) => {
    const [x, y] = pixel(a, b, zoom);
    return y * width + x;
  };
  let buildings;
  if (pack.manifest.buildings) {
    buildings = await fujiBuildings(pack, signal, () => {
      height.retry = true;
      issues.add("건물 자료 읽기 오류");
    }, (site, az, limit, visit) => walkCells(site, az, limit,
      (a, b, x, y) => visit(a, b, meters(wordAt(x, y)))));
    height.fujiRay = buildings.ray;
  }
  async function worker() {
    while (needed.size) {
      signal?.throwIfAborted();
      const key = needed.values().next().value;
      needed.delete(key);
      tiles.set(key, null);
      let rgb = null;
      try {
        const bytes = await pack.readTerrain(key % 32768, Math.floor(key / 32768), signal);
        signal?.throwIfAborted();
        if (bytes) rgb = pack.manifest.version === "1.0.0"
          ? await decodeFujiTile(bytes, key % 32768, Math.floor(key / 32768), signal)
          : await decodeTerrain(bytes, signal);
        else issues.add("자료 구역 밖");
      } catch (error) {
        signal?.throwIfAborted();
        if (error.name === "AbortError") throw error;
        height.retry = true;
        issues.add("표고 타일 읽기 오류");
      }
      tiles.set(key, rgb);
      current = undefined;
    }
  }
  height.load = () => {
    if (loading) return loading;
    if (!needed.size && !buildings?.pending.size) return;
    const tasks = Array.from({ length: 4 }, worker);
    if (buildings?.pending.size) tasks.push(...Array.from({ length: 2 }, buildings.worker));
    loading = Promise.all(tasks).then(() => {
      height.notice = [...issues].join(" · ");
      height.onLoad?.();
      return true;
    }).finally(() => { loading = undefined; });
    return loading;
  };
  signal?.throwIfAborted();
  height(lat, lon);
  await height.load();
  return height;
}

function tileExt(source) {
  return source.tileExt ?? (source.format === "gsi-png" ? "png" : "txt");
}

const MAX_ONLINE_CACHE = 64;
const MAX_ONLINE_WORKERS = 6;
const MAX_FINE_PROBES = 16;
const CELL_SLOW = Symbol("cell-slow");
// 타일이 범위 상자 경계에 닿으면 반올림 차이를 피해 느린 경로로 보낸다(도 단위).
const CELL_MARGIN_DEG = 1e-9;

function tileCacheGet(key) {
  const cells = tileCache.get(key);
  if (!cells) return undefined;
  tileCache.delete(key);
  tileCache.set(key, cells);
  return cells;
}

function tileCacheSet(key, cells) {
  if (tileCache.has(key)) tileCache.delete(key);
  tileCache.set(key, cells);
  while (tileCache.size > MAX_ONLINE_CACHE) tileCache.delete(tileCache.keys().next().value);
}

function tileKey(source, tx, ty) {
  return `${source.id}/${source.zoom}/${tx}/${ty}`;
}

function parseTileKey(key) {
  const [sourceId, zoom, x, y] = key.split("/");
  return { sourceId, zoom: Number(zoom), x: Number(x), y: Number(y) };
}

function hasMissingCell(cells) {
  for (let i = 0; i < cells.length; i++) if (Number.isNaN(cells[i])) return true;
  return false;
}

function compactCells(cells) {
  return cells instanceof Float32Array ? cells : Float32Array.from(cells);
}

function tileBounds(x, y, zoom) {
  const width = 256 * 2 ** zoom;
  const lon = px => px / width * 360 - 180;
  const lat = py => Math.atan(Math.sinh(Math.PI * (1 - 2 * py / width))) / rad;
  return [lon(x * 256), lat((y + 1) * 256), lon((x + 1) * 256), lat(y * 256)];
}

function tileBoundsText(x, y, zoom) {
  const [west, south, east, north] = tileBounds(x, y, zoom);
  return `위도 ${south.toFixed(3)}~${north.toFixed(3)}°, 경도 ${west.toFixed(3)}~${east.toFixed(3)}°`;
}

async function readOnlineTile(source, x, y, options) {
  const result = await readRawTile(source, x, y, options);
  const raw = source.vertical;
  if (result.status !== "ok" || !raw || (raw.unit === "m" && !raw.geoid)) return result;
  // 원본 캐시를 공유하므로 변환은 요청별 사본에 한 번만 적용한다.
  const cells = Float32Array.from(result.cells, value => metres(value, raw.unit) - (raw.geoid?.heightM ?? 0));
  return { ...result, cells };
}

async function readRawTile(source, x, y, { signal, edition }) {
  if (typeof source.readTile === "function") {
    const result = await source.readTile(x, y, { zoom: source.zoom, signal });
    if (result?.status === "ok" && result.cells) {
      const cells = compactCells(result.cells);
      return { status: "ok", cells, partial: hasMissingCell(cells) };
    }
    if (result?.status === "missing") return { status: "missing", reason: result.reason ?? "자료 없음" };
    return { status: "temporary", reason: result?.reason ?? "요청 실패" };
  }
  const url = `${source.url}/${source.zoom}/${x}/${y}.${tileExt(source)}`;
  const cacheKey = JSON.stringify([url, edition]);
  const cached = tileCacheGet(cacheKey);
  if (cached) return { status: "ok", cells: cached, partial: hasMissingCell(cached) };
  let response;
  try {
    const timeout = AbortSignal.timeout(15000);
    response = await fetch(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: "no-store",
    });
  } catch (error) {
    if (error.name === "TimeoutError") return { status: "temporary", reason: "요청 시간 초과" };
    if (error.name === "AbortError") throw error;
    if (error instanceof TypeError) return { status: "temporary", reason: "요청 실패" };
    throw error;
  }
  if (response.status === 404 || response.status === 204) return { status: "missing", reason: "자료 없음" };
  if (response.status === 408 || response.status === 504) return { status: "temporary", reason: "요청 시간 초과" };
  if (!response.ok) return { status: "temporary", reason: "요청 실패" };
  let cells;
  try {
    if (source.format === "gsi-png") {
      cells = await decodeGsiTerrain(new Uint8Array(await response.arrayBuffer()), signal);
    } else {
      cells = parseTile(await response.text());
      if (!cells) throw new Error("응답 형식 오류");
    }
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    signal?.throwIfAborted();
    return { status: "temporary", reason: "응답 형식 오류" };
  }
  signal?.throwIfAborted();
  const compact = compactCells(cells);
  tileCacheSet(cacheKey, compact);
  return { status: "ok", cells: compact, partial: hasMissingCell(compact) };
}

// 공급처 자료를 실제 지원 범위와 간격 순으로 고르고, 같은 공급처의 더 성긴 자료만 대체로 허용한다.
export async function terrain(lat, lon, {
  sourceId, providers, edition = "current", signal, pack,
} = {}) {
  if (pack) return packedTerrain(lat, lon, pack, signal);
  let list = (providers ?? terrainProviders).map(verticalProvider);
  if (sourceId) {
    list = list.map(provider => ({
      ...provider,
      sources: provider.sources.filter(source => source.id === sourceId),
    })).filter(provider => provider.sources.length);
  }
  const { groups, rejected } = rankProviders(list, lat, lon);
  const tiles = new Map();
  const missing = new Set();
  const needed = new Set();
  const requests = new Map();
  const issues = new Set();
  const fallbackRecords = new Map();
  const blockedRecords = new Map();
  let provider = null, providerSources = [], selected = null, status = "selected", retry = false;
  let fineProbes = 0, uniformCoverage = false, uniformCompatible = false, sourceIndex = new Map(), lastLookup = null;
  const planCache = new Map();
  let cellReady = false, cellBoxes = null, cellMaxZoom = 0;
  const loadedCount = new Map(), missingBySource = new Map(), failedSources = new Set(), provisionalRecords = new Map();
  const provisionalByTile = new Map();
  let loadQueue = Promise.resolve();

  function normalize(source, owner) {
    return {
      ...source,
      provider: source.provider ?? owner.id,
      providerName: source.providerName ?? owner.name ?? source.provider ?? "공급처",
    };
  }

  function coveringAt(latitude, longitude) {
    if (uniformCoverage) return providerSources.length && covers(providerSources[0], latitude, longitude) ? providerSources : [];
    return providerSources.filter(source => covers(source, latitude, longitude));
  }

  function tileKey(source, tx, ty) {
    return (sourceIndex.get(source) + 1) * 2 ** 46 + ty * (2 ** source.zoom) + tx;
  }

  function cellId(source, px, py) {
    if (source.zoom > 15) return `${source.id}/${source.zoom}/${px}/${py}`;
    return (sourceIndex.get(source) + 1) * 2 ** 48 + py * (256 * 2 ** source.zoom) + px;
  }

  function finerReference(candidate, latitude, longitude, missed) {
    if (missed) return missed.source;
    return providerSources.find(source => source !== candidate &&
      source.spacingM < candidate.spacingM && !covers(source, latitude, longitude)) ?? null;
  }

  function sectionText(source, latitude, longitude) {
    const [px, py] = pixel(latitude, longitude, source.zoom);
    return tileBoundsText(Math.floor(px / 256), Math.floor(py / 256), source.zoom);
  }

  function sectionList(sections) {
    const list = [...sections];
    if (list.length <= 2) return list.join(", ");
    return `${list.slice(0, 2).join(", ")} 외 ${list.length - 2}구간`;
  }

  function fallbackMessage(record) {
    const from = record.from, to = record.to;
    const why = record.reason === "coverage"
      ? `${from.name} ${spacingText(from)} 범위 밖`
      : `${from.name} 자료 없음`;
    const where = record.sections.size ? ` (${sectionList(record.sections)})` : "";
    return `${why}${where} → ${to.name} ${spacingText(to)} 대체 · ${spacingText(from)} → ${spacingText(to)}`;
  }

  function blockedMessage(record) {
    const where = record.sections.size ? ` (${sectionList(record.sections)})` : "";
    return `${record.from.name} → ${record.to.name} 수직 기준·지면 구분 불일치로 대체 보류${where}`;
  }

  function provisionalMessage(record) {
    const stored = [...record.sections.values()];
    const where = stored.length ? ` (${stored.length <= 2 ? stored.join(", ")
      : `${stored.slice(0, 2).join(", ")} 외 ${stored.length - 2}구간`})` : "";
    return `${record.from.name} ${spacingText(record.from)} 확인 한도로 일부 구간 ${record.to.name} ${spacingText(record.to)} 잠정 사용${where}`;
  }

  function noticeText() {
    return [...issues,
      ...[...fallbackRecords.values()].map(record => fallbackMessage(record)),
      ...[...blockedRecords.values()].map(record => blockedMessage(record)),
      ...[...provisionalRecords.values()].map(record => provisionalMessage(record)),
    ].join(" · ");
  }

  function activeZoom() {
    let zoom = selected?.zoom ?? providerSources[0]?.zoom ?? 11;
    for (const source of providerSources) {
      if ((loadedCount.get(source.id) ?? 0) > 0) zoom = Math.max(zoom, source.zoom);
    }
    return zoom;
  }

  function sync() {
    const fallbacks = [...fallbackRecords.values()].map(record => ({
      from: summary(record.from), to: summary(record.to), reason: record.reason,
      section: [...record.sections][0] ?? "", sections: [...record.sections],
      count: record.sections.size, message: fallbackMessage(record),
    }));
    const blocked = [...blockedRecords.values()].map(record => ({
      from: summary(record.from), to: summary(record.to),
      section: [...record.sections][0] ?? "", sections: [...record.sections],
      count: record.sections.size, message: blockedMessage(record),
    }));
    const provisional = [...provisionalRecords.values()].map(record => ({
      from: summary(record.from), to: summary(record.to),
      get section() { return [...record.sections.values()][0] ?? ""; },
      get sections() { return [...record.sections.values()]; },
      get count() { return record.sections.size; },
      get message() { return provisionalMessage(record); },
    }));
    const coverage = providerSources[0]?.coverage;
    cellBoxes = provider && uniformCompatible && coverage && typeof coverage !== "function"
      ? (Array.isArray(coverage.regions) ? coverage.regions : Array.isArray(coverage) ? [coverage]
        : Array.isArray(coverage.bounds) ? [coverage.bounds] : null)
      : null;
    cellReady = !!(cellBoxes && cellBoxes.length && providerSources.length);
    cellMaxZoom = cellReady ? Math.max(...providerSources.map(source => source.zoom)) : 0;
    planCache.clear();
    height.zoom = activeZoom();
    height.retry = retry;
    height.status = status;
    height.source = selected ? summary(selected) : null;
    height.selection = {
      status, source: height.source, fallback: fallbacks[0] ?? null, fallbacks, blocked, provisional, retry,
    };
  }

  const distant = new Set();
  let loads = 0;
  function farHeight(source) {
    const width = 256 * 2 ** source.zoom;
    let current, active, seen;
    const farRequested = new Set();
    const MAX_FAR_REQUESTS = 16;
    function tileCovered(tx, ty) {
      const [west, south, east, north] = tileBounds(tx, ty, source.zoom);
      return covers(source, (south + north) / 2, (west + east) / 2) || covers(source, south, west) ||
        covers(source, north, east) || covers(source, south, east) || covers(source, north, west);
    }
    function request(tx, ty, checkCoverage = false) {
      const key = tileKey(source, tx, ty);
      active = tiles.get(key);
      if (active !== undefined || missing.has(key)) return false;
      if (checkCoverage && !tileCovered(tx, ty)) return false;
      if (needed.has(key) || requests.has(key)) return false;
      if (!farRequested.has(key)) {
        if (farRequested.size >= MAX_FAR_REQUESTS) return false;
        farRequested.add(key);
      }
      needed.add(key);
      distant.add(key);
      return true;
    }
    const far = (latitude, longitude) => {
      if (!covers(source, latitude, longitude)) return undefined;
      return far.valueAt(...pixel(latitude, longitude, source.zoom), true);
    };
    far.zoom = source.zoom;
    far.cellAt = (latitude, longitude) => {
      const [x, y] = pixel(latitude, longitude, source.zoom);
      return source.zoom > 15 ? `${source.id}/${source.zoom}/${x}/${y}` : y * width + x;
    };
    far.valueAt = (x, y, pointCovered = false) => {
      if (!pointCovered) {
        const lon = (x + 0.5) / width * 360 - 180;
        const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / width))) * 180 / Math.PI;
        if (!covers(source, lat, lon)) {
          active = undefined;
          current = undefined;
          return undefined;
        }
      }
      const index = (y >> 8) * width + (x >> 8);
      if (index !== current || seen !== loads) {
        current = index;
        seen = loads;
        request(x >> 8, y >> 8);
      }
      return active?.[(y & 255) * 256 + (x & 255)];
    };
    height.queueRays = (site, azimuths, limitM = 0) => {
      let waiting = false;
      current = undefined;
      for (const az of azimuths) walkCells(site, az, limitM, (start, stop, x, y) => {
        if (stop > skyLimit(site) && request(x, y, true)) waiting = true;
      }, source.zoom - 8);
      return waiting;
    };
    return far;
  }

  function recordFallback(found, latitude, longitude) {
    const from = found.fallbackFrom, to = found.source, reason = found.fallbackReason;
    if (!from || !to || !reason) return;
    const key = `${from.id}>${to.id}:${reason}`;
    let record = fallbackRecords.get(key);
    if (!record) {
      record = { from, to, reason, sections: new Set() };
      fallbackRecords.set(key, record);
    }
    const sectionSource = reason === "missing" ? from : to;
    const [px, py] = pixel(latitude, longitude, sectionSource.zoom);
    const x = Math.floor(px / 256), y = Math.floor(py / 256);
    if (record.x === x && record.y === y) return;
    record.x = x;
    record.y = y;
    const section = tileBoundsText(x, y, sectionSource.zoom);
    if (record.sections.has(section)) return;
    record.sections.add(section);
    if (status === "selected") status = "fallback";
    sync();
  }

  function recordProvisional(from, to, latitude, longitude, fineKey) {
    if (!from || !to || from.id === to.id) return;
    if (fineKey === undefined) {
      const [fx, fy] = pixel(latitude, longitude, from.zoom);
      fineKey = tileKey(from, Math.floor(fx / 256), Math.floor(fy / 256));
    }
    const key = `${from.id}>${to.id}`;
    const previousKey = provisionalByTile.get(fineKey);
    if (previousKey && previousKey !== key) {
      const previous = provisionalRecords.get(previousKey);
      if (previous) {
        previous.sections.delete(fineKey);
        if (!previous.sections.size) provisionalRecords.delete(previousKey);
      }
    }
    let record = provisionalRecords.get(key);
    let added = Boolean(previousKey && previousKey !== key);
    if (!record) {
      record = { from, to, sections: new Map() };
      provisionalRecords.set(key, record);
      added = true;
    }
    if (provisionalByTile.get(fineKey) === key && record.sections.has(fineKey)) {
      if (added) sync();
      return;
    }
    provisionalByTile.set(fineKey, key);
    record.sections.set(fineKey, sectionText(from, latitude, longitude));
    if (added) sync();
  }

  function clearProvisionalTile(key) {
    const recordKey = provisionalByTile.get(key);
    if (!recordKey) return;
    provisionalByTile.delete(key);
    const record = provisionalRecords.get(recordKey);
    if (!record) return;
    record.sections.delete(key);
    if (!record.sections.size) provisionalRecords.delete(recordKey);
  }

  function recordBlocked(from, to, latitude, longitude) {
    const key = `${from.id}>${to.id}`;
    let record = blockedRecords.get(key);
    if (!record) {
      record = { from, to, sections: new Set() };
      blockedRecords.set(key, record);
    }
    const section = sectionText(to, latitude, longitude);
    if (record.sections.has(section)) return;
    record.sections.add(section);
    sync();
  }

  function provisionalAt(covering, index, latitude, longitude, missed) {
    const current = covering[index];
    for (let j = index + 1; j < covering.length; j++) {
      const later = covering[j];
      const [px, py] = pixel(latitude, longitude, later.zoom);
      const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
      const key = tileKey(later, tx, ty);
      if (missing.has(key) || !tiles.has(key)) continue;
      if (!compatible(current, later)) return null;
      if (missed && !compatible(missed.source, later)) return null;
      const cells = tiles.get(key);
      if (cells === null) return null;
      const [cfx, cfy] = pixel(latitude, longitude, current.zoom);
      const provisionalKey = tileKey(current, Math.floor(cfx / 256), Math.floor(cfy / 256));
      return { source: later, key, cell: cellId(later, px, py), loaded: true,
        failed: false, blocked: false, provisional: true, provisionalFrom: current, provisionalKey,
        fallbackFrom: null, fallbackReason: null, value: cells[(py & 255) * 256 + (px & 255)] };
    }
    return null;
  }

  function sourceFor(latitude, longitude, { enqueue = true, probeFine = true } = {}) {
    if (!provider) return null;
    if (lastLookup && lastLookup.lat === latitude && lastLookup.lon === longitude) {
      const result = lastLookup.result;
      if (result) {
        if (enqueue && !result.loaded && !result.blocked && result.key) needed.add(result.key);
        if (probeFine && result.provisionalFrom && result.provisionalKey && fineProbes < MAX_FINE_PROBES
          && !needed.has(result.provisionalKey) && !requests.has(result.provisionalKey)
          && !tiles.has(result.provisionalKey) && !missing.has(result.provisionalKey)) {
          fineProbes++;
          needed.add(result.provisionalKey);
          planCache.clear();
        }
      }
      return result;
    }
    const covering = coveringAt(latitude, longitude);
    if (!covering.length) {
      lastLookup = { lat: latitude, lon: longitude, result: null };
      return null;
    }
    let start = 0;
    if (uniformCompatible && covering.length > 1 && (!probeFine || fineProbes >= MAX_FINE_PROBES)) {
      while (start < covering.length - 1) {
        const id = covering[start].id;
        if ((loadedCount.get(id) ?? 0) > 0 || failedSources.has(id)) break;
        start++;
      }
    }
    let missed = null, skipped = start > 0 ? covering[0] : null;
    let nx, ny, skippedKey;
    for (let i = start; i < covering.length; i++) {
      const candidate = covering[i];
      if (nx === undefined) {
        nx = (longitude + 180) / 360;
        ny = (1 - Math.asinh(Math.tan(latitude * rad)) / Math.PI) / 2;
      }
      const width = 256 * 2 ** candidate.zoom;
      const fx = nx * width, fy = ny * width;
      const px = Math.floor(fx), py = Math.floor(fy);
      const tx = Math.floor(fx / 256), ty = Math.floor(fy / 256);
      const key = tileKey(candidate, tx, ty);
      const cell = probeFine ? undefined : cellId(candidate, px, py);
      if (missing.has(key)) {
        if (!missed) missed = { source: candidate, tx, ty };
        continue;
      }
      const selectedReference = selected && candidate !== selected ? selected : null;
      const reference = skipped ?? missed?.source ?? selectedReference ?? finerReferenceFor(candidate, latitude, longitude);
      if (reference && !compatible(reference, candidate)) {
        return { source: candidate, key, cell, loaded: false, failed: false, blocked: true,
          provisionalFrom: skipped ?? undefined, reference, value: undefined };
      }
      const coverageRef = reference && reference.spacingM < candidate.spacingM ? reference : null;
      const fallbackFrom = missed?.source ?? coverageRef;
      const fallbackReason = missed ? "missing" : fallbackFrom ? "coverage" : null;
      const cells = tiles.get(key);
      if (cells === undefined) {
        const coarsest = i === covering.length - 1;
        const probe = coarsest || (probeFine && fineProbes < MAX_FINE_PROBES);
        if (enqueue && probe) {
          if (!needed.has(key) && !requests.has(key)) fineProbes++;
          needed.add(key);
          planCache.clear();
        }
        if (probeFine && probe) {
          const provisional = provisionalAt(covering, i, latitude, longitude, missed);
          if (provisional) return provisional;
          return { source: candidate, key, cell, loaded: false, failed: false, blocked: false,
            fallbackFrom, fallbackReason, value: undefined };
        }
        if (!skipped) {
          skipped = candidate;
          skippedKey = key;
        }
        if (!coarsest) continue;
        return { source: candidate, key, cell, loaded: false, failed: false, blocked: false,
          provisionalFrom: skipped === candidate ? undefined : skipped,
          fallbackFrom: missed?.source ?? null, fallbackReason: missed ? "missing" : null, value: undefined };
      }
      if (cells === null) {
        return { source: candidate, key, cell, loaded: true, failed: true, blocked: false,
          temporary: true, fallbackFrom: null, fallbackReason: null, value: undefined };
      }
      if (skipped) {
        if (skippedKey === undefined) {
          const [sfx, sfy] = pixel(latitude, longitude, skipped.zoom);
          skippedKey = tileKey(skipped, Math.floor(sfx / 256), Math.floor(sfy / 256));
        }
        return { source: candidate, key, cell, loaded: true, failed: false, blocked: false,
          provisional: true, provisionalFrom: skipped, provisionalKey: skippedKey, fallbackFrom: null, fallbackReason: null,
          value: cells[(py & 255) * 256 + (px & 255)] };
      }
      return { source: candidate, key, cell, loaded: true, failed: false, blocked: false,
        fallbackFrom, fallbackReason, value: cells[(py & 255) * 256 + (px & 255)] };
    }
    return null;
  }

  function finerReferenceFor(candidate, latitude, longitude) {
    if (uniformCoverage) return null;
    return providerSources.find(source => source !== candidate &&
      source.spacingM < candidate.spacingM && !covers(source, latitude, longitude)) ?? null;
  }

  const height = (latitude, longitude, alongRay = false) => {
    const found = sourceFor(latitude, longitude, { enqueue: true, probeFine: true });
    if (!found) return undefined;
    if (found.blocked) {
      if (found.reference) recordBlocked(found.reference, found.source, latitude, longitude);
      if (found.provisionalFrom) {
        if (found.provisionalKey && missing.has(found.provisionalKey) && Number.isFinite(found.value)) {
          clearProvisionalTile(found.provisionalKey);
          recordFallback({ source: found.source, fallbackFrom: found.provisionalFrom, fallbackReason: "missing" }, latitude, longitude);
        } else {
          height.provisionalCount++;
          recordProvisional(found.provisionalFrom, found.source, latitude, longitude, found.provisionalKey);
        }
      }
      return undefined;
    }
    if (found.provisional && found.provisionalFrom) {
      if (found.provisionalKey && missing.has(found.provisionalKey)) {
        if (Number.isFinite(found.value)) {
          clearProvisionalTile(found.provisionalKey);
          recordFallback({ source: found.source, fallbackFrom: found.provisionalFrom, fallbackReason: "missing" }, latitude, longitude);
        }
      } else {
        height.provisionalCount++;
        recordProvisional(found.provisionalFrom, found.source, latitude, longitude, found.provisionalKey);
      }
    }
    if (found.loaded && !found.failed && !found.provisional && found.fallbackFrom && Number.isFinite(found.value)) {
      recordFallback(found, latitude, longitude);
    }
    return found.value;
  };
  height.provisionalCount = 0;
  Object.defineProperty(height, "notice", { get: noticeText, enumerable: true });

  function existingAt(latitude, longitude) {
    if (!provider) return null;
    const covering = coveringAt(latitude, longitude);
    let skipped = null;
    for (const candidate of covering) {
      const [px, py] = pixel(latitude, longitude, candidate.zoom);
      const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
      const key = tileKey(candidate, tx, ty);
      if (missing.has(key) || !tiles.has(key)) {
        if (!skipped) skipped = candidate;
        continue;
      }
      const selectedReference = selected && candidate !== selected ? selected : null;
      const reference = skipped ?? selectedReference ?? finerReference(candidate, latitude, longitude, null);
      if (reference && !compatible(reference, candidate)) return null;
      const cells = tiles.get(key);
      if (cells === null) return { source: candidate, failed: true, value: undefined };
      return { source: candidate, value: cells[(py & 255) * 256 + (px & 255)] };
    }
    return null;
  }

  height.existing = (latitude, longitude) => existingAt(latitude, longitude)?.value;
  height.existingSource = (latitude, longitude) => {
    const found = existingAt(latitude, longitude);
    return found && !found.failed ? summary(found.source) : undefined;
  };
  height.existingCellAt = (latitude, longitude) => {
    const found = existingAt(latitude, longitude);
    if (!found || found.failed) return undefined;
    const [px, py] = pixel(latitude, longitude, found.source.zoom);
    return cellId(found.source, px, py);
  };
  height.cellAt = (latitude, longitude) => sourceFor(latitude, longitude, { enqueue: false, probeFine: false })?.cell;
  height.sourceLabel = (latitude, longitude) => {
    const found = sourceFor(latitude, longitude, { enqueue: false, probeFine: false });
    return found && !found.failed && !found.blocked ? found.source.name : undefined;
  };
  height.cellSource = (latitude, longitude) => {
    const found = sourceFor(latitude, longitude, { enqueue: false, probeFine: false });
    return found && !found.failed && !found.blocked ? summary(found.source) : undefined;
  };

  function sectionTextCell(source, cx, cy, zoom) {
    const shift = zoom - source.zoom + 8;
    return tileBoundsText(cx >> shift, cy >> shift, source.zoom);
  }

  function makePlan(tx, ty, zoom) {
    const covering = providerSources;
    const [west, south, east, north] = tileBounds(tx, ty, zoom);
    let inside = false;
    for (const box of cellBoxes) {
      if (box[0] + CELL_MARGIN_DEG <= west && east <= box[2] - CELL_MARGIN_DEG &&
        box[1] + CELL_MARGIN_DEG <= south && north <= box[3] - CELL_MARGIN_DEG) {
        inside = true;
        break;
      }
    }
    if (!inside) return CELL_SLOW;
    let start = 0;
    if (covering.length > 1) {
      while (start < covering.length - 1) {
        const id = covering[start].id;
        if ((loadedCount.get(id) ?? 0) > 0 || failedSources.has(id)) break;
        start++;
      }
    }
    let missed = null;
    let skipped = start > 0 ? covering[0] : null;
    let skippedKey;
    if (skipped) {
      const dzSkipped = zoom - skipped.zoom;
      if (dzSkipped < 0) return CELL_SLOW;
      skippedKey = tileKey(skipped, tx >> dzSkipped, ty >> dzSkipped);
      // 건너뛴 타일이 이미 누락이면 잠정 기록과 누락 대체를 가리는 느린 경로에 맡긴다.
      if (missing.has(skippedKey)) return CELL_SLOW;
    }
    for (let i = start; i < covering.length; i++) {
      const candidate = covering[i];
      const dz = zoom - candidate.zoom;
      if (dz < 0) return CELL_SLOW;
      const key = tileKey(candidate, tx >> dz, ty >> dz);
      if (missing.has(key)) {
        if (!missed) missed = { source: candidate, tx: tx >> dz, ty: ty >> dz };
        continue;
      }
      const selectedReference = selected && candidate !== selected ? selected : null;
      const reference = skipped ?? missed?.source ?? selectedReference;
      if (reference && !compatible(reference, candidate)) return CELL_SLOW;
      const coverageRef = reference && reference.spacingM < candidate.spacingM ? reference : null;
      const fallbackFrom = missed?.source ?? coverageRef;
      const fallbackReason = missed ? "missing" : fallbackFrom ? "coverage" : null;
      const cells = tiles.get(key);
      if (cells === undefined) {
        if (i === covering.length - 1) {
          if (!needed.has(key) && !requests.has(key)) return CELL_SLOW;
          needed.add(key);
          return { kind: "none" };
        }
        if (!skipped) {
          skipped = candidate;
          skippedKey = key;
        }
        continue;
      }
      if (cells === null) return { kind: "none" };
      if (skipped) {
        return { kind: "provisional", from: skipped, to: candidate, fineKey: skippedKey, dz, cells,
          pairKey: `${skipped.id}>${candidate.id}` };
      }
      if (fallbackFrom) {
        const sectionSource = fallbackReason === "missing" ? fallbackFrom : candidate;
        return { kind: "fallback", from: fallbackFrom, to: candidate, reason: fallbackReason, dz, cells,
          sectionZoom: sectionSource.zoom, recordKey: `${fallbackFrom.id}>${candidate.id}:${fallbackReason}` };
      }
      return { kind: "loaded", cells, dz };
    }
    return { kind: "none" };
  }

  function recordProvisionalCell(plan, cx, cy, zoom) {
    const from = plan.from, to = plan.to, key = plan.pairKey, fineKey = plan.fineKey;
    const previousKey = provisionalByTile.get(fineKey);
    if (previousKey && previousKey !== key) {
      const previous = provisionalRecords.get(previousKey);
      if (previous) {
        previous.sections.delete(fineKey);
        if (!previous.sections.size) provisionalRecords.delete(previousKey);
      }
    }
    let record = provisionalRecords.get(key);
    let added = Boolean(previousKey && previousKey !== key);
    if (!record) {
      record = { from, to, sections: new Map() };
      provisionalRecords.set(key, record);
      added = true;
    }
    if (provisionalByTile.get(fineKey) === key && record.sections.has(fineKey)) {
      if (added) sync();
      return;
    }
    provisionalByTile.set(fineKey, key);
    record.sections.set(fineKey, sectionTextCell(from, cx, cy, zoom));
    if (added) sync();
  }

  function recordFallbackCell(plan, cx, cy, zoom) {
    const key = plan.recordKey;
    let record = fallbackRecords.get(key);
    if (!record) {
      record = { from: plan.from, to: plan.to, reason: plan.reason, sections: new Set() };
      fallbackRecords.set(key, record);
    }
    const shift = zoom - plan.sectionZoom + 8;
    const x = cx >> shift, y = cy >> shift;
    if (record.x === x && record.y === y) return;
    record.x = x;
    record.y = y;
    const section = tileBoundsText(x, y, plan.sectionZoom);
    if (record.sections.has(section)) return;
    record.sections.add(section);
    if (status === "selected") status = "fallback";
    sync();
  }

  function cellValue(cx, cy, zoom) {
    if (!cellReady || fineProbes < MAX_FINE_PROBES || zoom < cellMaxZoom) return CELL_SLOW;
    const tx = cx >> 8, ty = cy >> 8, size = 2 ** zoom;
    if (tx < 0 || ty < 0 || tx >= size || ty >= size) return CELL_SLOW;
    const cacheKey = (ty * size + tx) * 32 + zoom;
    let plan = planCache.get(cacheKey);
    if (plan === undefined) {
      plan = makePlan(tx, ty, zoom);
      planCache.set(cacheKey, plan);
    }
    if (plan === CELL_SLOW) return CELL_SLOW;
    if (plan.kind === "loaded") {
      const dz = plan.dz;
      return plan.cells[(((cy >> dz) & 255) << 8) | ((cx >> dz) & 255)];
    }
    if (plan.kind === "provisional") {
      const dz = plan.dz;
      const value = plan.cells[(((cy >> dz) & 255) << 8) | ((cx >> dz) & 255)];
      height.provisionalCount++;
      recordProvisionalCell(plan, cx, cy, zoom);
      return value;
    }
    if (plan.kind === "fallback") {
      const dz = plan.dz;
      const value = plan.cells[(((cy >> dz) & 255) << 8) | ((cx >> dz) & 255)];
      if (Number.isFinite(value)) recordFallbackCell(plan, cx, cy, zoom);
      return value;
    }
    return undefined;
  }
  height.cellValue = cellValue;

  async function processTile(key, tileSource, x, y) {
    const result = await readOnlineTile(tileSource, x, y, { signal, edition });
    if (result.status === "ok") {
      tiles.set(key, result.cells);
      loadedCount.set(tileSource.id, (loadedCount.get(tileSource.id) ?? 0) + 1);
      clearProvisionalTile(key);
      if (result.partial) issues.add("일부 셀 자료 없음");
    } else if (result.status === "missing") {
      missing.add(key);
      missingBySource.set(tileSource.id, (missingBySource.get(tileSource.id) ?? 0) + 1);
      tiles.delete(key);
      clearProvisionalTile(key);
    } else {
      tiles.set(key, null);
      failedSources.add(tileSource.id);
      clearProvisionalTile(key);
      issues.add(result.reason ?? "요청 실패");
      retry = true;
    }
    sync();
  }

  height.load = () => {
    planCache.clear();
    if (!needed.size || signal?.aborted) return;
    const keys = [];
    for (const key of needed) {
      needed.delete(key);
      if (!tiles.has(key) && !missing.has(key)) keys.push(key);
    }
    if (!keys.length) return;
    let cursor = 0, firstError, rejected = false;
    async function worker() {
      while (cursor < keys.length) {
        if (signal?.aborted) return;
        const key = keys[cursor++];
        if (tiles.has(key) || missing.has(key)) continue;
        if (requests.has(key)) { await requests.get(key).catch(() => {}); continue; }
        const tileSource = providerSources[Math.floor(key / 2 ** 46) - 1];
        if (!tileSource) continue;
        const tileIndex = key % 2 ** 46;
        const size = 2 ** tileSource.zoom;
        const x = tileIndex % size, y = Math.floor(tileIndex / size);
        const promise = processTile(key, tileSource, x, y);
        requests.set(key, promise);
        try {
          await promise;
        } catch (error) {
          if (!rejected) firstError = error;
          rejected = true;
        } finally {
          requests.delete(key);
        }
      }
    }
    const workers = Array.from({ length: Math.min(MAX_ONLINE_WORKERS, keys.length) }, () => worker);
    const run = loadQueue.then(async () => {
      try {
        await Promise.allSettled(workers.map(start => start()));
      } finally {
        loads++;
      }
      if (rejected) throw firstError;
      sync();
      height.onLoad?.();
      return true;
    });
    loadQueue = run.catch(() => {});
    return run;
  };

  async function select() {
    if (!groups.length) {
      if (rejected.length) {
        status = "unconfirmed";
        issues.add("출처·수직 기준 미확인으로 높이 보류");
      } else {
        status = "unsupported";
        issues.add("지원 구역 밖");
      }
      return;
    }
    provider = groups[0].provider;
    providerSources = (provider.sources ?? [])
      .filter(source => !source.provider || source.provider === provider.id)
      .filter(completeSource)
      .map(source => normalize(source, provider))
      .sort((a, b) => a.spacingM - b.spacingM);
    sourceIndex = new Map(providerSources.map((source, index) => [source, index]));
    uniformCoverage = providerSources.length > 0 && providerSources.every(source => source.coverage === providerSources[0].coverage);
    uniformCompatible = uniformCoverage && providerSources.every((source, i) =>
      i === 0 || compatible(providerSources[i - 1], source));
    const covering = coveringAt(lat, lon);
    if (!covering.length) {
      status = "unsupported";
      issues.add("지원 구역 밖");
      return;
    }
    let missed = null;
    for (const candidate of covering) {
      const reference = finerReference(candidate, lat, lon, missed);
      if (reference && !compatible(reference, candidate)) {
        status = "incompatible";
        recordBlocked(reference, candidate, lat, lon);
        return;
      }
      const [px, py] = pixel(lat, lon, candidate.zoom);
      const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
      const key = tileKey(candidate, tx, ty);
      const result = await readOnlineTile(candidate, tx, ty, { signal, edition });
      signal?.throwIfAborted();
      if (result.status === "ok") {
        tiles.set(key, result.cells);
        loadedCount.set(candidate.id, (loadedCount.get(candidate.id) ?? 0) + 1);
        if (result.partial) issues.add("일부 셀 자료 없음");
        selected = candidate;
        const cellValue = result.cells[(py & 255) * 256 + (px & 255)];
        if (reference && Number.isFinite(cellValue)) {
          recordFallback({ source: candidate, fallbackFrom: reference, fallbackReason: missed ? "missing" : "coverage" }, lat, lon);
          status = "fallback";
        }
        return;
      }
      if (result.status === "missing") {
        missing.add(key);
        missingBySource.set(candidate.id, (missingBySource.get(candidate.id) ?? 0) + 1);
        if (!missed) missed = { source: candidate, tx, ty };
        if (candidate === covering.at(-1)) {
          status = "missing";
          issues.add(result.reason ?? "자료 없음");
        }
        continue;
      }
      tiles.set(key, null);
      failedSources.add(candidate.id);
      issues.add(result.reason ?? "요청 실패");
      retry = true;
      status = "temporary";
      selected = candidate;
      return;
    }
  }

  function prefetch() {
    if (!selected || !["selected", "fallback"].includes(status)) return;
    const [px, py] = pixel(lat, lon, selected.zoom);
    const cx = Math.floor(px / 256), cy = Math.floor(py / 256);
    for (let i = 0; i < 9; i++) {
      const key = tileKey(selected, cx + i % 3 - 1, cy + Math.floor(i / 3) - 1);
      if (!tiles.has(key) && !missing.has(key)) needed.add(key);
    }
  }

  sync();
  await select();
  signal?.throwIfAborted();
  if (providerSources.length) {
    const farSource = providerSources.at(-1);
    const baseSource = selected ?? providerSources[0];
    if (compatible(baseSource, farSource)) {
      height.far = farHeight(farSource);
    } else {
      const unknownFar = () => undefined;
      unknownFar.zoom = farSource.zoom;
      unknownFar.cellAt = () => undefined;
      height.far = unknownFar;
    }
  }
  prefetch();
  sync();
  while (needed.size) {
    if (!await height.load()) break;
    signal?.throwIfAborted();
  }
  signal?.throwIfAborted();
  sync();
  return height;
}

function elevation(angle, height, eye) {
  return Math.atan2((earth + height) * Math.cos(angle) - earth - eye,
    (earth + height) * Math.sin(angle)) / rad;
}

// Z15는 경선과 위선의 다음 교차점만 유지한다. 수천 개의 사진 열마다 정렬·좌표 재투영 방지
function walkCells(site, az, end, visit, zoom = site.height.zoom) {
  const { lat, lon } = site;
  const width = 256 * 2 ** zoom, step = 2 * Math.PI / width;
  const phi = lat * rad, sin = Math.sin(phi), cos = Math.cos(phi);
  const east = Math.sin(az * rad), north = Math.cos(az * rad);
  const rise = cos * north, x0 = (lon + 180) * rad / step;
  const dx = east < 0 ? -1 : 1;
  let dy = rise > 0 ? -1 : 1;
  let [x, y] = pixel(lat, lon, zoom);
  function longitude() {
    if (Math.abs(east) < 1e-14) return Infinity;
    const t = Math.tan((x + (dx > 0 ? 1 : 0) - x0) * step);
    const m = earth * Math.atan(cos * t / (east + sin * north * t));
    return m < -1e-6 ? Infinity : m;
  }

  // sin(위도) = sin(phi) cos(a) + rise sin(a). 정점 이후 두 번째 근 사용
  const turn = earth * Math.atan(rise / sin);
  let returning = false;
  function latitude() {
    const level = Math.tanh((width / 2 - y - (dy > 0 ? 1 : 0)) * step);
    const det = rise * rise - (level - sin) * (level + sin);
    if (det < 0) return Infinity;
    const q = rise + (rise > 0 ? 1 : -1) * Math.sqrt(det);
    const t = returning ? q / (level + sin) : (level - sin) / q;
    const m = 2 * earth * Math.atan(t);
    return m < -1e-6 || !Number.isFinite(m) ? Infinity : m;
  }
  let a = longitude(), b = latitude(), start = 0;
  while (start < end) {
    if (!returning && turn > 0 && turn < end && b >= turn) {
      returning = true;
      dy = -dy;
      b = latitude();
    }
    const stop = Math.min(a, b, end);
    if (stop - start > 1e-6 && visit(start, stop, x, y, y * width + x) === false) break;
    if (stop === end) break;
    if (a <= stop + 1e-6) { x += dx; a = longitude(); }
    if (b <= stop + 1e-6) { y += dy; b = latitude(); }
    start = Math.max(start, stop);
  }
}

// 대권과 격자선 한 줄의 교차 거리. crossings()와 칸 추적이 같은 식을 쓴다.
function xCross(line, x0, step, cos, sin, east, caz) {
  const t = Math.tan((line - x0) * step);
  return earth * Math.atan(cos * t / (east + sin * caz * t));
}
function yCrossings(line, step, sin, north) {
  const level = Math.tanh(line * step);
  const root = Math.sqrt(north * north - (level - sin) * (level + sin));
  const q = north + (north < 0 ? -root : root);
  return [2 * earth * Math.atan((level - sin) / q), 2 * earth * Math.atan(q / (level + sin))];
}

// 온라인 능선 탐색: 격자선 교차와 30 m 절단을 한 순서로 합치며 칸을 함께 넘긴다.
// 칸은 지나온 마지막 격자선 번호와 방향에서 바로 정한다(누적 없음).
// 중점이 교차 1 mm 안이면 그 칸만 느린 경로와 같은 식으로 구한다.
function ridgeCells(site, az, end, zoom, visit) {
  const bearing = az * rad, phi = site.lat * rad;
  const sin = Math.sin(phi), cos = Math.cos(phi);
  const caz = Math.cos(bearing);
  const north = cos * caz, east = Math.sin(bearing);
  const width = 256 * 2 ** zoom, half = width / 2;
  const step = 2 * Math.PI / width;
  const arc = end / earth;
  const x0 = site.lon * rad / step;
  const x1 = x0 + Math.atan2(east * Math.sin(arc), cos * Math.cos(arc) - sin * caz * Math.sin(arc)) / step;
  const z = a => sin * Math.cos(a) + north * Math.sin(a);
  const zEnd = z(arc);
  const turn = Math.atan(north / sin);
  // 반올림 오차는 width*2^-49 px로 본다. x는 픽셀 기울기(|east|cos)/(earth*step),
  // y는 z 공간 기울기 min(|north|,|northEnd|)/(earth*step)로 비교한다(고위도 1/cos^2 배율 상쇄).
  // 어느 쪽이든 그 오차를 1 mm 안에서 1 mm로 부풀릴 만큼 작으면(정점 포함) 이 함수는 false.
  const margin = 1e-3, rounding = width * 2 ** -49;
  if (turn > 0 && turn < arc) return false;
  const northEnd = north * Math.cos(arc) - sin * Math.sin(arc);
  const slopeX = Math.abs(east) * cos / (earth * step);
  const slopeY = Math.min(Math.abs(north), Math.abs(northEnd)) / (earth * step);
  if (slopeX * margin <= rounding || slopeY * margin <= rounding) return false;
  const xLo = Math.floor(Math.min(x0, x1)) + 1, xHi = Math.max(x0, x1);
  const xStep = east >= 0 ? 1 : -1;
  let xLine = east >= 0 ? xLo : Math.ceil(xHi) - 1;
  function nextX() {
    if (east >= 0 ? xLine >= xHi : xLine < xLo) return null;
    const line = xLine;
    xLine += xStep;
    return [xCross(line, x0, step, cos, sin, east, caz), line];
  }
  const yc0 = Math.atanh(sin) / step, ycEnd = Math.atanh(zEnd) / step;
  let yc = north > 0 ? Math.floor(yc0) + 1 : Math.ceil(yc0) - 1;
  const yLimit = ycEnd, yStep = north > 0 ? 1 : -1, yDy = north > 0 ? -1 : 1;
  function nextY() {
    if (north > 0 ? yc >= yLimit : yc <= yLimit) return null;
    const line = yc;
    yc += yStep;
    return [yCrossings(line, step, sin, north)[0], line, yDy];
  }
  let ix = east >= 0 ? Math.floor(x0) : Math.ceil(x0) - 1;
  let iy = north > 0 ? Math.floor(yc0) : Math.ceil(yc0) - 1;
  const back = m => m <= 0 ? m : m < margin ? 0 : -Infinity;
  let lastX = back(xCross(east >= 0 ? ix : ix + 1, x0, step, cos, sin, east, caz));
  let lastY = back(yCrossings(north > 0 ? iy : iy + 1, step, sin, north)[0]);
  let xEvent = nextX(), yEvent = nextY();
  let m30 = 30, start = 0;
  for (;;) {
    let m = end, kind = 3;
    if (m30 < end) { m = m30; kind = 0; }
    if (xEvent && (xEvent[0] < m || (xEvent[0] === m && kind >= 2))) { m = xEvent[0]; kind = 1; }
    if (yEvent && (yEvent[0] < m || (yEvent[0] === m && kind >= 2))) { m = yEvent[0]; kind = 2; }
    if (m - start >= 1e-6) {
      const mid = (start + m) / 2;
      let cx = ix + half, cy = half - 1 - iy;
      const nearX = Math.min(mid - lastX, (xEvent ? xEvent[0] : Infinity) - mid);
      const nearY = Math.min(mid - lastY, (yEvent ? yEvent[0] : Infinity) - mid);
      if (Math.min(nearX, nearY) <= margin) {
        const { lat, lon } = rayPosition(site, bearing, mid / earth);
        cx = Math.floor((lon + 180) / 360 * width);
        cy = Math.floor((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) / 2 * width);
      }
      visit(start, m, cx, cy);
      start = m;
    }
    if (kind === 0) m30 += 30;
    else if (kind === 1) { ix = east >= 0 ? xEvent[1] : xEvent[1] - 1; lastX = xEvent[0]; xEvent = nextX(); }
    else if (kind === 2) { iy = yEvent[2] < 0 ? yEvent[1] : yEvent[1] - 1; lastY = yEvent[0]; yEvent = nextY(); }
    else break;
  }
  return true;
}

// 대권과 격자선의 교차 거리를 구한다. 위도는 정점을 지나며 두 번 교차할 수 있다.
function crossings(phi, lon, bearing, end, grid, zoom = 11) {
  const arc = end / earth;
  const sin = Math.sin(phi), cos = Math.cos(phi);
  const caz = Math.cos(bearing);
  const north = cos * caz, east = Math.sin(bearing);
  const cuts = [end];
  // 단면의 기존 해상도와 Z11보다 촘촘한 표고 자료도 유지한다.
  if (grid) {
    for (let m = 30; m < end; m += 30) cuts.push(m);
  }
  const step = 2 * Math.PI / (256 * 2 ** zoom);
  const x0 = lon * rad / step;
  const x1 = x0 + Math.atan2(east * Math.sin(arc), cos * Math.cos(arc) - sin * caz * Math.sin(arc)) / step;
  for (let x = Math.floor(Math.min(x0, x1)) + 1; x < Math.max(x0, x1); x++) {
    cuts.push(xCross(x, x0, step, cos, sin, east, caz));
  }
  // sin(위도) = sin(phi) cos(a) + north sin(a). tan(a/2)의 이차식으로 푼다.
  const z = a => sin * Math.cos(a) + north * Math.sin(a);
  const turn = Math.atan(north / sin);
  const values = [sin, z(arc)];
  if (turn > 0 && turn < arc) values.push(z(turn));
  const low = Math.atanh(Math.min(...values)) / step;
  const high = Math.atanh(Math.max(...values)) / step;
  for (let y = Math.floor(low) + 1; y < high; y++) {
    for (const m of yCrossings(y, step, sin, north)) {
      if (m > 0 && m < end) cuts.push(m);
    }
  }
  return cuts.sort((a, b) => a - b);
}

function* sightPoints(cuts, lowest, grid) {
  let start = 0, probe = 30;
  for (const stop of cuts) {
    // 모서리의 두 교차 거리에 생기는 부동소수점 차이는 한 점으로 본다.
    if (stop - start < 1e-6) continue;
    const minimum = Math.max(start, Math.min(stop, lowest));
    // 셀 정보가 없는 분지 단면 등은 기존 거리 표본을 유지한다.
    if (grid || (probe > stop && stop !== cuts.at(-1))) {
      yield [minimum, (start + stop) / 2];
    } else {
      while (probe <= stop) {
        yield [probe, probe];
        probe += 30;
      }
      if (stop === cuts.at(-1) && stop !== probe - 30) yield [stop, stop];
    }
    start = stop;
  }
}

function* pointsBeyond(points, fromM) {
  for (const [m, inside] of points) {
    if (inside > fromM) yield [Math.max(m, fromM), inside];
  }
}

// 사진의 깊이 보간은 가림 판정과 달리 등간격 표고 표본 사이의 경사를 사용한다.
function* depthPoints(limit) {
  const end = limit - 0.01;
  for (let m = 30; m < end; m += 30) yield [m, m];
  yield [end, end];
}

export function rayPosition(site, bearing, b) {
  const phi = site.lat * rad;
  const lat = Math.asin(Math.sin(phi) * Math.cos(b) +
    Math.cos(phi) * Math.sin(b) * Math.cos(bearing));
  const lon = site.lon + Math.atan2(Math.sin(bearing) * Math.sin(b) * Math.cos(phi),
    Math.cos(b) - Math.sin(phi) * Math.sin(lat)) / rad;
  return { lat: lat / rad, lon };
}

// 셀 내부에서 표고를 읽고 그 구간에서 시선이 가장 낮은 위치와 비교한다.
export function sight(site, az, alt, limit, checkTargetCell, errorM = site.errorM, previous, samples, points) {
  if (site.buildingTrace) {
    const ray = site.buildingTrace(az, alt, limit, checkTargetCell);
    if (!previous) return ray;
    if (ray.state === "가림" || previous.state === "통과") Object.assign(previous, ray);
    return previous;
  }
  const phi = site.lat * rad;
  const bearing = az * rad;
  // 격자는 내부에서만 읽으므로 선택점 직전의 짧은 셀도 포함한다.
  const end = limit - (site.height.cellAt ? 1e-6 : 0.01);
  const trace = previous ?? { state: "통과", lastM: end, clearanceM: Infinity, sameCellM: Infinity };
  const slope = Math.tan(alt * rad);
  let checkedM = site.fromM ?? 0;
  const lowest = -earth * Math.atan(slope);
  function check(m, h, cell, source) {
    const a = m / earth;
    if (!Number.isFinite(h)) {
      samples?.push({ m, unknown: true });
      if (!trace.partial || m < trace.partial.start) trace.partial = { checkedM, start: m, limit };
      trace.missing = true;
      if (trace.state === "통과") Object.assign(trace, { state: "자료 부족", lastM: m, reason: "표고 누락" });
      // 뒤쪽의 확실한 가림은 앞의 결측과 별도로 판정한다.
      return;
    }
    checkedM = m;
    // 시선과 표본의 지구 중심 방향 직선이 만나는 해발에서 지형 해발을 뺀다.
    const scale = Math.cos(a) - slope * Math.sin(a);
    if (scale <= 0) return false;
    const gap = (earth + site.eye) / scale - earth - h;
    const same = checkTargetCell && site.targetCell != null && cell === site.targetCell;
    samples?.push({ m, ...rayPosition(site, bearing, a), height: h, line: h + gap, unknown: same && gap <= 0,
      estimated: same && site.sampled, ...(source && { source }) });
    if (same) trace.sameCellM = Math.min(trace.sameCellM, gap);
    else trace.clearanceM = Math.min(trace.clearanceM, gap);
    if (same && site.sampled) {
      site.uncertain = true;
      trace.estimated = true;
      return;
    }
    if (gap <= 0 && trace.state !== "가림") {
      if (!same) Object.assign(trace, { state: "가림", lastM: m, reason: "확인된 가림 표본" });
      else if (trace.state === "통과") {
        Object.assign(trace, { state: "자료 부족", lastM: m, reason: "전경과 같은 표고 셀" });
        trace.missing = true;
      }
    }
  }
  if (site.height.wordAt && (!points || points === "depth")) {
    let flags = 0;
    const { fromM = 0 } = site;
    walkCells(site, az, end, (start, stop, x, y, cell) => {
      if (stop <= fromM) return;
      start = Math.max(start, fromM);
      const word = site.height.wordAt(x, y);
      flags |= word & 255;
      const m = points === "depth" ? (start + stop) / 2 : Math.max(start, Math.min(stop, lowest));
      const before = trace.clearanceM;
      const result = check(m, meters(word), cell, samples && sources[word & 255]);
      if (trace.clearanceM <= 0 && trace.clearanceM < before) {
        trace.blocker = m + (m === stop ? -1 : 1) * Math.min((stop - start) / 2, 0.01);
      }
      return result;
    });
    trace.sources ??= [];
    for (const code of [5, 10]) {
      if ((flags & code) && !trace.sources.includes(sources[code])) trace.sources.push(sources[code]);
    }
  } else {
    const { cellAt, zoom } = site.height;
    points ??= sightPoints(crossings(phi, site.lon, bearing, end, cellAt, zoom), lowest, cellAt);
    if (site.fromM) points = pointsBeyond(points, site.fromM);
    for (const [m, inside] of points) {
      const { lat, lon } = rayPosition(site, bearing, inside / earth);
      const cell = checkTargetCell && site.targetCell != null ? cellAt(lat, lon) : null;
      if (check(m, site.height(lat, lon, true), cell) === false) break;
    }
  }
  if (Number.isFinite(errorM)) {
    trace.range = trace.clearanceM <= -errorM ? "가림"
      : trace.missing || trace.sameCellM <= -errorM ? "미확인"
      : trace.clearanceM <= errorM ? "경계" : trace.sameCellM <= errorM ? "미확인" : "통과";
  }
  return trace;
}

export function coverage(trace) {
  if (!trace?.partial) return "";
  const { checkedM, start, limit } = trace.partial;
  return ` · ${Math.round(checkedM)} m까지 연속 검사 · ${Math.round(start)}~${Math.round(limit)} m 구간에 표고 누락`;
}

export function samplePosition(lat, lon, east, south) {
  return [lat - south / 111195, lon + east / (111195 * Math.cos(lat * Math.PI / 180))];
}

export function sampleAt(plan, lat, lon, height, east, south, tripodM, errorM) {
  return viewpoint(plan, ...samplePosition(lat, lon, east, south), height, tripodM, errorM);
}

export function surveyGrid(sample, spacing) {
  return Array.from({ length: 77 }, (_, i) =>
    sample((i % 11 - 5) * spacing, (Math.floor(i / 11) - 3) * spacing));
}

// 북쪽부터 시계 방향. 행 끝과 다음 행의 시작은 이웃이 아니다.
export function surveyNeighbors(index, spacing) {
  const x = index % 11, y = Math.floor(index / 11);
  return [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]].map(([dx,dy],i) => ({
    direction: ["북","북동","동","남동","남","남서","서","북서"][i],
    metres: Math.hypot(dx,dy)*spacing,
    index: x+dx < 0 || x+dx >= 11 || y+dy < 0 || y+dy >= 7 ? null : index + 11*dy + dx,
  }));
}

export const skyLimit = site => Math.max(15000, site.distance + 2000);

// 일본 표고 자료의 최고점(후지산 검봉). 시선이 이보다 높아지면 더 먼 지형은 가릴 수 없다.
const highestM = 3776;

// 기본 범위보다 짧아지지 않는다. 해수면 아래로 내려가는 시선은 해수면에 닿는 곳에서 끝낸다.
export function farLimit(site, altitude) {
  const h = altitude * rad;
  const nearest = (earth + site.eye) * Math.cos(h);
  const angle = h < 0 && nearest < earth - 1 ? -h - Math.acos(nearest / earth)
    : Math.acos(Math.min(1, nearest / (earth + highestM))) - h;
  return Math.max(skyLimit(site), earth * angle);
}

// 늘린 구간만 보는 촬영지. 온라인에서는 1 km 타일 수백 장 대신 같은 공급처의 성긴 자료를 쓴다.
const beyond = site => ({ ...site, height: site.height.far ?? site.height, fromM: skyLimit(site) });

// 기본 범위를 통과한 시선만 이어서 검사한다. 늘린 구간의 결측은 far에 따로 남긴다.
function extendSight(site, trace, rays) {
  if (trace.state !== "통과" || site.buildingTrace) return { trace };
  const extended = { ...trace };
  for (const [az, alt] of rays) {
    const limit = farLimit(site, alt);
    if (limit > skyLimit(site)) sight(beyond(site), az, alt, limit, false, site.errorM, extended);
  }
  if (extended.state === "자료 부족") return { trace, far: extended };
  if (extended.state === "통과") extended.lastM = farLimit(site, rays[0][1]);
  return { trace: extended };
}

export function centerTrace(site, az, alt, checkTargetCell) {
  return extendSight(site, sight(site, az, alt, skyLimit(site), checkTargetCell), [[az, alt]]);
}

// 표본 사이의 진입과 이탈을 모두 남긴다. 지도에서 지정한 실제 지점은
// 30 m 격자에 맞추지 않고 그 거리에서 시선과 만나는 표본으로 넣는다.
export function terrainDepths(site, { az, alt }, point) {
  const samples = [{ m: 0, lat: site.lat, lon: site.lon, height: site.ground, line: site.eye }];
  const limit = Math.max(skyLimit(site), (point?.m ?? 0) + 30);
  sight(site, az, alt, limit, false, undefined, undefined, samples, site.height.wordAt ? "depth" : depthPoints(limit));
  if (point) {
    const i = samples.findIndex(s => s.m >= point.m - 1e-6);
    samples.splice(i, Math.abs(samples[i].m - point.m) < 1e-6 ? 1 : 0, { ...point, line: point.height });
  }
  const hits = [];
  let missing = false, blocked = false;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    if (b.unknown) {
      missing = true;
      continue;
    }
    const start = a.line - a.height, end = b.line - b.height;
    if ((end === 0 && start !== 0) || start * end < 0 || b.m === point?.m) {
      const t = end === 0 ? 1 : start / (start - end);
      const at = key => t === 1 ? b[key] : a[key] + t * (b[key] - a[key]);
      hits.push({ m: at("m"), lat: at("lat"), lon: at("lon"), height: at("height"),
        state: blocked ? "가림" : missing ? "가림 미확인" : "보임", missing });
      blocked = true;
    }
    if (end < 0) blocked = true;
  }
  return { samples, hits, missing };
}

// 천체가 낮아져 한계만 늘어날 때 같은 촬영지의 가까운 능선을 다시 계산하지 않는다.
const nearRidges = new WeakMap();

// 천체 중심 검사와 같은 거리까지 가장 높은 고도각을 찾는다. far는 늘린 구간의 결측이다.
export function ridge(site, az, limitM = skyLimit(site)) {
  if (!nearRidges.has(site)) nearRidges.set(site, new Map());
  const known = nearRidges.get(site);
  const before = site.height.provisionalCount ?? 0;
  const near = known.get(az) ?? nearRidge(site, az);
  // 읽지 않은 타일이나 잠정 높이로 끝난 결과는 다음에 다시 검사
  if (!near.missing && (site.height.provisionalCount ?? 0) === before) known.set(az, near);
  if (limitM <= skyLimit(site)) return near;
  const line = cellRidge(beyond(site), az, limitM, near.edges.length ? Math.tan(near.edges[0] * rad) : undefined);
  return { ...near, ...(line.edges.length && line), missing: near.missing, far: line.missing };
}

// 셀마다 시선 기울기를 비교한다. 늘린 구간은 최고봉도 이미 찾은 능선을 넘지 못하는 거리에서 끝낸다.
function cellRidge(site, az, to, slope = -Infinity) {
  const { height, fromM = 0 } = site;
  let missing = false, peak;
  const eye = earth + site.eye;
  const rise = (angle, h) => (Math.cos(angle) - eye / (earth + h)) / Math.sin(angle);
  walkCells(site, az, to, (start, stop, x, y) => {
    if (stop <= fromM) return;
    if (fromM && rise(start / earth, highestM) <= slope) return false;
    const word = height.wordAt?.(x, y);
    let h = height.valueAt ? height.valueAt(x, y) : meters(word);
    if (!height.wordAt && !height.valueAt) {
      const { lat, lon } = rayPosition(site, az * rad, (start + stop) / (2 * earth));
      h = height(lat, lon, true);
    }
    if (!Number.isFinite(h)) {
      missing = true;
      return fromM && height.absent?.() ? false : undefined;
    }
    // 눈높이 아래의 셀은 끝점 또는 접선에서 고도각 최대
    if (h <= site.eye && slope >= 0) return;
    const angle = h > site.eye ? start / earth :
      Math.max(start / earth, Math.min(stop / earth, Math.acos((earth + h) / eye)));
    const value = rise(angle, h);
    if (value > slope) {
      slope = value;
      peak = { inside: (start + stop) / (2 * earth), h, source: sources[word & 255] };
    }
  }, height.zoom ?? 11);
  if (!peak) return { missing, edges: [] };
  const { lat, lon } = rayPosition(site, az * rad, peak.inside);
  return { missing, edges: [Math.atan(slope) / rad], point: [lat, lon, peak.h], source: peak.source };
}

function nearRidge(site, az) {
  if (site.height.wordAt) return cellRidge(site, az, skyLimit(site));
  if (site.height.selection && !site.fromM && !site.buildingTrace) {
    const bearing = az * rad;
    const zoom = site.height.zoom;
    const end = skyLimit(site) - 1e-6;
    const cellValue = site.height.cellValue;
    let alt = -90, peak, peakHeight, missing = false;
    // 수평 시선은 구간 안쪽에서 높이를 읽고 구간 시작 거리에서 고도각을 비교한다.
    const consider = (start, height) => {
      if (!Number.isFinite(height)) { missing = true; return; }
      const angle = elevation(start / earth, height, site.eye);
      if (angle > alt) { alt = angle; peak = start; peakHeight = height; }
    };
    // 기울기가 작아 칸 추적을 믿기 어려운 시선과 칸 주소가 없는 지형은 main의 느린 루프 하나로 계산한다.
    const slowLoop = () => {
      let from = 0;
      for (const stop of crossings(site.lat * rad, site.lon, bearing, end, true, zoom)) {
        if (stop - from < 1e-6) continue;
        const { lat, lon } = rayPosition(site, bearing, (from + stop) / 2 / earth);
        consider(from, site.height(lat, lon, true));
        from = stop;
      }
    };
    if (!cellValue || !ridgeCells(site, az, end, zoom, (start, stop, cellX, cellY) => {
      let height = cellValue(cellX, cellY, zoom);
      if (height === CELL_SLOW) {
        const { lat, lon } = rayPosition(site, bearing, (start + stop) / 2 / earth);
        height = site.height(lat, lon, true);
      }
      consider(start, height);
    })) slowLoop();
    if (peak === undefined) return { missing, edges: [] };
    const { lat, lon } = rayPosition(site, bearing, peak / earth);
    return { missing, edges: [alt], point: [lat, lon, peakHeight] };
  }
  const samples = [];
  const trace = sight(site, az, 0, skyLimit(site), false, undefined, undefined, samples);
  let alt = -90, point;
  for (const sample of samples) {
    if (!Number.isFinite(sample.height)) continue;
    const angle = elevation(sample.m / earth, sample.height, site.eye);
    if (angle > alt) {
      alt = angle;
      point = [sample.lat, sample.lon, sample.height];
    }
  }
  return point ? { missing: !!trace.missing, edges: [alt], point } : { missing: !!trace.missing, edges: [] };
}

// 상세 검사만 표본을 보관한다. 구도 불일치나 전경 가림도 천체 중심 검사를 막지 않는다.
export function sightSections(site, target, contact = false, limitM = farLimit(site, target.altitude)) {
  function section(az, alt, limit, checkTargetCell) {
    const samples = [{ m: 0, height: site.ground, line: site.eye }];
    const trace = sight({ ...site }, az, alt, Math.min(limit, skyLimit(site)), checkTargetCell, undefined, undefined, samples);
    if (limit > skyLimit(site)) sight(beyond(site), az, alt, limit, false, undefined, trace, samples);
    const blocks = [];
    const gaps = [];
    let active;
    for (const point of samples.slice(1)) {
      if (point.unknown) {
        gaps.push(point);
        active = undefined;
      } else if (point.height >= point.line) {
        if (!active) {
          active = { entry: point };
          blocks.push(active);
        }
      } else if (active) {
        active.exitM = point.m;
        active = undefined;
      }
    }
    const entry = blocks[0]?.entry;
    const first = gaps.length && gaps[0].m < entry?.m ? undefined : entry;
    return { az, limit, basicM: skyLimit(site), samples, blocks, gaps, first, trace };
  }
  const front = section(site.terrainAz ?? site.az, site.terrainAlt ?? site.alt, site.distance, true);
  if (site.trace?.shapeBlock) front.shapeBlock = site.trace.shapeBlock;
  if (site.trace?.shapeGap) {
    const gap = { m: site.trace.shapeGap, unknown: true };
    front.gaps.push(gap);
    front.samples.push(gap);
    front.samples.sort((a, b) => a.m - b.m);
  }
  return [front, section(target.azimuth, target.altitude, limitM, target.overlap || contact)];
}

export function viewpoint(plan, lat, lon, height, tripodM = 1.6, errorM, blocker) {
  const from = lat * rad;
  const to = plan.latitude * rad;
  const delta = (plan.longitude - lon) * rad;
  const east = Math.cos(to) * Math.sin(delta);
  const north = Math.cos(from) * Math.sin(to) - Math.sin(from) * Math.cos(to) * Math.cos(delta);
  const arc = Math.atan2(Math.hypot(east, north),
    Math.sin(from) * Math.sin(to) + Math.cos(from) * Math.cos(to) * Math.cos(delta));
  const distance = arc * earth;
  const ground = height(lat, lon);
  const eye = height.cameraM ?? ground + tripodM;
  const { bearing: az, altitude: alt } = foregroundAngles(plan, lat, lon, eye);
  const targetCell = height.cellAt?.(plan.latitude, plan.longitude);
  // DEM 윤곽을 추정할 때만 해당 표고 셀을 전경 자체로 취급한다.
  const surface = plan.demSurface === true && !plan.shape && plan.foreground === "mountain" &&
    targetCell != null && typeof height.sourceAt === "function" &&
    /^후지산 DEM(?:5[ABC]|10B)$/.test(plan.source) &&
    plan.source === `후지산 ${height.sourceAt(plan.latitude, plan.longitude)}` &&
    Number.isFinite(plan.elevationM) && height(plan.latitude, plan.longitude) === plan.elevationM;
  const sampled = surface || (plan.shape?.source === "dem" && plan.shape.rule !== "fixed");
  const site = { lat, lon, height, ground, tripodM, eye, errorM, distance, az, alt, targetCell, sampled };
  if (distance > plan.radiusKm * 1000) site.foreground = "반경 밖";
  else if (![eye, distance, az, alt].every(Number.isFinite) || distance < 1 ||
      (targetCell != null && height.cellAt(lat, lon) === targetCell)) site.foreground = "자료 부족";
  else {
    site.observer = new Astronomy.Observer(lat, lon, eye);
    if (height.delft) {
      site.scene = height.delft(lat, lon, eye, plan);
      const front = site.scene.front;
      const terrain = site.scene.terrain;
      const state = terrain === "지형 가림" || front.hit ? "가림" :
        terrain.includes("미확인") ? "자료 부족" : front.state;
      site.trace = { state, reason: terrain, lastM: distance };
    } else {
      // DEM 격자 순회는 구면 호를 따라 실제 전경 좌표에 도달해야 한다.
      site.terrainAz = (Math.atan2(east, north) / rad + 360) % 360;
      site.terrainAlt = elevation(arc, plan.elevationM, eye);
      // 같은 화면 열의 앞선 가림 거리를 새 시선으로 재검사. 가려진 후보를 버릴 때만 사용
      if (blocker > 0 && blocker < distance - 1e-6 && height.wordAt) {
        const point = rayPosition(site, site.terrainAz * rad, blocker / earth);
        const h = height(point.lat, point.lon, true);
        if (height.cellAt(point.lat, point.lon) !== targetCell &&
            elevation(blocker / earth, h, eye) >= site.terrainAlt) return null;
      }
      site.trace = sight(site, site.terrainAz, site.terrainAlt, distance, true);
    }
    site.foreground = site.trace.state;
    if (height.fujiRay) {
      site.fujiBuilding = height.fujiRay(site, site.terrainAz, site.terrainAlt, distance);
      if (site.foreground === "통과" || site.fujiBuilding.state === "가림") site.foreground = site.fujiBuilding.state;
    }
  }
  return site;
}

// M31 광학 타원 190′ × 60′, 천구 북쪽에서 동쪽으로 38° (README 출처).
const m31 = { majorArcmin: 190, minorArcmin: 60, paDeg: 38 };

export function targetEllipse(plan) {
  if (plan.target === "M31") return m31;
  const { majorArcmin, minorArcmin, paDeg } = plan;
  return plan.target === "custom" && [majorArcmin, minorArcmin, paDeg].every(Number.isFinite)
    ? { majorArcmin, minorArcmin, paDeg } : null;
}

function ellipseAxes(site, azimuth, h, ellipse) {
  const lat = site.lat * rad;
  const az = azimuth * rad;
  // 천구 북극을 중심의 접평면에 투영한다. 화면 오른쪽은 방위각 증가 방향이다.
  const north = Math.atan2(-Math.cos(lat) * Math.sin(az),
    Math.sin(lat) * Math.cos(h) - Math.cos(lat) * Math.sin(h) * Math.cos(az));
  const angle = north - ellipse.paDeg * rad;
  const a = Math.tan(ellipse.majorArcmin / 120 * rad);
  const b = Math.tan(ellipse.minorArcmin / 120 * rad);
  const ax = a * Math.sin(angle), ay = a * Math.cos(angle);
  const bx = b * Math.cos(angle), by = -b * Math.sin(angle);
  return { a, ax, ay, bx, by };
}

export function skyEdge(site, result, t, scale = 1) {
  if (result.ellipse === null) return { az: result.azimuth, alt: result.altitude };
  const h = result.altitude * rad;
  const r = scale * Math.tan(result.radiusDeg * rad);
  const { ax, ay, bx, by } = result.radiusDeg ? { ax: r, ay: 0, bx: 0, by: r }
    : ellipseAxes(site, result.azimuth, h, result.ellipse ?? m31);
  const right = ax * Math.cos(t) + bx * Math.sin(t);
  const up = ay * Math.cos(t) + by * Math.sin(t);
  const horizontal = Math.cos(h) - up * Math.sin(h);
  return {
    az: result.azimuth + Math.atan2(right, horizontal) / rad,
    alt: Math.atan2(Math.sin(h) + up * Math.cos(h), Math.hypot(horizontal, right)) / rad,
  };
}

export function buildingCheck(scene, body, outline = false, contact = false, inspect = true) {
  const front = scene.front ?? buildingRay(scene);
  const center = buildingRay(scene, { az: body.azimuth, alt: body.altitude }, contact);
  if (body.ellipse === null) outline = inspect = false;
  let hit = center.hit, clear = center.state === "통과", missing = center.state === "자료 부족";
  for (let i = 0; (outline || inspect) && i < 64; i++) {
    const ray = buildingRay(scene, skyEdge(scene, body, i * Math.PI / 32), contact);
    if (ray.hit && (!hit || ray.hit.distance < hit.distance)) hit = ray.hit;
    clear ||= ray.state === "통과";
    missing ||= ray.state === "자료 부족";
  }
  const extent = hit ? clear ? "부분 가림" : missing ? "가림 · 범위 미확인" : "전체 가림" :
    missing ? "윤곽 미확인" : "윤곽 통과";
  const state = front.hit ? "전경 가림" : center.hit || (outline && hit) ? "천체 가림" :
    front.state === "자료 부족" || center.state === "자료 부족" || (outline && missing) ? "자료 부족" : "통과";
  return { front, center, extent: body.ellipse === null ? "점 대상" : outline || inspect ? extent : null,
    hit, state, limit: scene.limit, contact };
}

export function buildingText(check, site, result) {
  if (site?.fujiBuilding || result?.fujiBuilding) {
    function describe(ray) {
      if (!ray) return "미검사";
      if (!ray.hit) return ray.state === "통과" ? `통과 (${Math.round(ray.limit)} m)` : `미확인 (${ray.reason})`;
      const { id, distance, line, height, h_m } = ray.hit;
      return `가림 #${id} · ${distance.toFixed(1)} m 지점 · 시선 해발 ${line.toFixed(1)} m / 건물 해발 ${height.toFixed(1)} m (지상 ${h_m} m)`;
    }
    return `전경 건물 ${describe(site?.fujiBuilding)} · 천체 건물 ${describe(result?.fujiBuilding)}`;
  }
  if (!check) return "건물 가림 미확인";
  if (!check.extent) check = buildingCheck(site.scene, result, false, check.contact);
  const details = hit => `${hit.id} · ${hit.distance.toFixed(2)} m · 시선 ${hit.line.toFixed(2)} m / 건물 ${hit.height.toFixed(2)} m`;
  const ray = r => r.hit ? `가림 ${details(r.hit)}` : r.state === "통과" ? "통과" : "미확인";
  return `전경 건물 ${ray(check.front)} · 천체 중심(${check.limit} m) ${ray(check.center)} · ${check.extent}` +
    (check.hit && !check.center.hit ? ` ${details(check.hit)}` : "");
}

function ellipseOutline(plan, site, azimuth, h, da, f, limit, ellipse, lens, inspect) {
  const { a, ax, ay, bx, by } = ellipseAxes(site, azimuth, h, ellipse);

  // 중심 + 장축 cos(t) + 단축 sin(t). 네 프레임 경계까지의 여유 최솟값은
  // 중심 여유에서 두 축의 경계 법선 성분의 빗변 길이를 뺀 값이다.
  function camera(right, up, depth) {
    const horizontal = depth * Math.cos(h) - up * Math.sin(h);
    const vertical = depth * Math.sin(h) + up * Math.cos(h);
    const ahead = horizontal * Math.cos(da) - right * Math.sin(da);
    return lens.rotate(horizontal * Math.sin(da) + right * Math.cos(da),
      vertical * Math.cos(f) - ahead * Math.sin(f),
      vertical * Math.sin(f) + ahead * Math.cos(f));
  }
  const center = camera(0, 0, 1);
  const major = camera(ax, ay, 0);
  const minor = camera(bx, by, 0);
  for (const [axis, size] of [plan.sensorWidthMm, plan.sensorHeightMm].entries()) {
    const slope = size / (2 * plan.focalLengthMm);
    for (const sign of [-1, 1]) {
      const margin = v => slope * v[2] + sign * v[axis];
      if (margin(center) < Math.hypot(margin(major), margin(minor))) return { state: "윤곽 잘림" };
    }
  }
  if (site.scene) return {};
  // 중심선과 타원 경계 모두 검사한다. 각간격을 거리로 환산한 표본 간격이다.
  const trace = inspect(azimuth, h / rad);
  const steps = Math.ceil(2 * Math.PI * a * limit / 30);
  for (let i = 0; i < steps; i++) {
    const t = 2 * Math.PI * i / steps;
    const right = ax * Math.cos(t) + bx * Math.sin(t);
    const up = ay * Math.cos(t) + by * Math.sin(t);
    const horizontal = Math.cos(h) - up * Math.sin(h);
    const vertical = Math.sin(h) + up * Math.cos(h);
    const bearing = azimuth + Math.atan2(right, horizontal) / rad;
    const alt = Math.atan2(vertical, Math.hypot(horizontal, right)) / rad;
    inspect(bearing, alt, trace);
  }
  return { trace };
}

// 달 중심의 접평면에서 오른쪽부터 위로 잰 태양 방향과 달에서 본 위상각.
export function moonLight(moon, sun, phase) {
  const d = (sun.azimuth - moon.azimuth) * rad;
  const h = moon.altitude * rad, s = sun.altitude * rad;
  const along = Math.cos(s) * Math.cos(d);
  const x = Math.cos(s) * Math.sin(d);
  const y = Math.sin(s) * Math.cos(h) - along * Math.sin(h);
  const z = Math.sin(s) * Math.sin(h) + along * Math.cos(h);
  const towardObserver = moon.dist / sun.dist - z;
  const fraction = (1 + towardObserver / Math.hypot(x, y, towardObserver)) / 2;
  return {
    fraction,
    angle: fraction === 0 || fraction === 1 ? null : Math.atan2(y, x),
    trend: phase === 0 || phase === 180 ? null : phase < 180 ? "waxing" : "waning",
  };
}

export function bodyPosition(body, site, date, plan = { target: "M31" }) {
  const eq = equatorial(plan, date, site.observer, body);
  const { azimuth, altitude } = Astronomy.Horizon(date, site.observer, eq.ra, eq.dec);
  return { azimuth, altitude, dist: eq.dist };
}

let moonPhaseAstronomy = null, moonPhaseFunction = null;
const moonPhases = new Map();
function moonPhase(date) {
  if (moonPhaseAstronomy !== Astronomy || moonPhaseFunction !== Astronomy.MoonPhase) {
    moonPhases.clear();
    moonPhaseAstronomy = Astronomy;
    moonPhaseFunction = Astronomy.MoonPhase;
  }
  if (!(date instanceof Date)) return Astronomy.MoonPhase(date);
  const key = date.getTime();
  let phase = moonPhases.get(key);
  if (phase === undefined) {
    phase = Astronomy.MoonPhase(date);
    if (moonPhases.size >= 4096) moonPhases.clear();
    moonPhases.set(key, phase);
  }
  return phase;
}

export function skyPosition(plan, site, date) {
  if (plan.target !== "moon") return bodyPosition(undefined, site, date, plan);
  const moon = bodyPosition(Astronomy.Body.Moon, site, date);
  // 달 모양(태양 방향·위상)은 표시나 위상 조건을 읽을 때만 계산한다.
  let light;
  Object.defineProperty(moon, "light", {
    enumerable: true, configurable: true,
    get() { return light ??= moonLight(moon, bodyPosition(Astronomy.Body.Sun, site, date), moonPhase(date)); },
  });
  return moon;
}

export function moonTarget(plan, radius) {
  const { placement } = plan;
  const scale = placement?.unit === "diameter" ? 2 * radius : 1;
  const gap = (placement?.gap ?? 0) * scale;
  const fixed = plan.moonCriterion === "lower";
  return {
    x: fixed ? 0 : placement ? placement.x * scale : plan.offsetXDeg,
    y: fixed ? radius + gap : placement ? placement.y * scale : plan.offsetYDeg,
    gap,
  };
}

// 달 중심을 북극으로 한 좌표계. 인접한 두 방향을 잇는 짧은 대원호에
// 수선을 내리되, 발이 구간을 벗어나면 가까운 끝점을 쓴다.
export function contourContact({ azimuth, altitude, radiusDeg }, columns) {
  const h = altitude * rad;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let last, nearest, lastComponent;
  for (const column of columns) {
    const { top } = column;
    if (top.foreground === "자료 부족" || top.uncertain) return;
    if (top.foreground !== "통과" || top.empty || top.eligible === false) {
      last = undefined;
      lastComponent = undefined;
      continue;
    }
    const component = top.component ?? column.component;
    if (last && component !== undefined && lastComponent !== undefined && component !== lastComponent)
      last = undefined;
    const d = (top.az - azimuth) * rad, f = top.alt * rad;
    const forward = Math.cos(f) * Math.cos(d);
    const next = [Math.cos(f) * Math.sin(d), Math.sin(f) * Math.cos(h) - forward * Math.sin(h),
      Math.sin(f) * Math.sin(h) + forward * Math.cos(h)];
    if (last) {
      const projection = dot(last, next);
      const along = next.map((v, i) => v - projection * last[i]);
      const length = Math.hypot(...along);
      if (length > 1e-12) {
        const angle = Math.atan2(length, projection);
        const t = Math.max(0, Math.min(angle, Math.atan2(along[2] / length, last[2])));
        const p = last.map((v, i) => v * Math.cos(t) + along[i] * Math.sin(t) / length);
        if (!nearest || p[2] > nearest[2]) nearest = p;
      }
    }
    last = next;
    lastComponent = component;
  }
  if (!nearest) return;
  const [x, y, z] = nearest;
  const distance = Math.atan2(Math.hypot(x, y), z) / rad;
  const angle = Math.atan2(y, x);
  const direction = r => {
    const across = Math.cos(r) * Math.cos(h) - Math.sin(r) * Math.sin(angle) * Math.sin(h);
    const east = Math.sin(r) * Math.cos(angle);
    const up = Math.cos(r) * Math.sin(h) + Math.sin(r) * Math.sin(angle) * Math.cos(h);
    return { az: azimuth + Math.atan2(east, across) / rad, alt: Math.atan2(up, Math.hypot(east, across)) / rad };
  };
  return { gap: distance - radiusDeg, angle, edge: direction(radiusDeg * rad), point: direction(distance * rad) };
}

// 지형·건물 검사와 분리해 대기 가정만 바꾼 같은 자리의 구도도 비교한다.
export function pointGeometry(plan, site, position, columns = []) {
  const moon = plan.target === "moon";
  const { azimuth, altitude, dist } = position;
  const da = (azimuth - site.az) * rad;
  const h = altitude * rad;
  const f = site.alt * rad;
  // 정렬 오차와 접촉은 광축과 무관하게 전경 기준으로 계산한다.
  const forward = Math.sin(h) * Math.sin(f) + Math.cos(h) * Math.cos(f) * Math.cos(da);
  const right = Math.cos(h) * Math.sin(da);
  const up = Math.sin(h) * Math.cos(f) - Math.cos(h) * Math.sin(f) * Math.cos(da);
  const x = Math.atan2(right, forward) / rad;
  const y = Math.atan2(up, forward) / rad;
  const result = { azimuth, altitude, x, y, state: "불일치" };
  if (!moon) result.ellipse = targetEllipse(plan);
  const outline = plan.mode === "outline" && (moon || result.ellipse !== null);
  const radius = moon ? Math.asin(1737.4 / (dist * Astronomy.KM_PER_AU)) / rad : 0;
  const lens = framing(plan);
  const [u, v, depth] = lens.rotate(right, up, forward);
  result.frameYDeg = Math.atan2(v, depth) / rad;
  // 중심 방향과 안쪽 단위 법선의 내적은 경계면까지 각거리의 사인이다.
  function margin(size, axis) {
    const slope = size / (2 * plan.focalLengthMm);
    return (slope * depth - Math.abs(axis)) / Math.hypot(1, slope);
  }
  const clearance = Math.min(margin(plan.sensorWidthMm, u), margin(plan.sensorHeightMm, v));
  result.frame = depth <= 0 || clearance < 0 ? "중심 화면 밖" :
    clearance < Math.sin(radius * rad) ? "원반 일부 잘림" : "화면 안";
  const target = moon && plan.placement ? moonTarget(plan, radius) :
    { x: plan.offsetXDeg, y: plan.offsetYDeg, gap: 0 };
  const dx = Math.abs(x - target.x);
  const dy = Math.abs(y - target.y);
  let error = Math.hypot(dx, dy);
  let matches = centerMatches(centerLimits(plan), dx, dy);
  if (moon) {
    const separation = Math.atan2(Math.hypot(right, up), forward) / rad;
    // 달 중심의 접평면에서 전경점과 최하단의 대원 각거리를 구한다.
    const east = -Math.cos(f) * Math.sin(da);
    const vertical = Math.sin(f) * Math.cos(h) - Math.cos(f) * Math.sin(h) * Math.cos(da);
    const distanceTo = r => Math.atan2(Math.hypot(east, vertical * Math.cos(r) + forward * Math.sin(r)),
      forward * Math.cos(r) - vertical * Math.sin(r)) / rad;
    const epsilon = 1e-10; // 경계에서 삼각함수 반올림 오차(도)
    result.radiusDeg = radius;
    if (position !== null && typeof position === "object" && "light" in position)
      Object.defineProperty(result, "light", { enumerable: true, configurable: true, get: () => position.light });
    else result.light = undefined;
    result.target = target;
    result.separationDeg = separation;
    result.overlap = separation <= radius + epsilon;
    result.lowerErrorDeg = distanceTo(radius * rad);
    result.centerMatch = matches;
    if (plan.moonCriterion === "contour") {
      const contact = contourContact(result, columns);
      result.contact = contact;
      if (!contact && site.foreground === "통과") return { result: { ...result, state: "자료 부족" } };
      error = Math.abs(contact?.gap - target.gap);
      matches &&= error <= plan.contactToleranceDeg + epsilon;
    } else if (plan.moonCriterion === "disk") {
      matches = result.overlap;
      error = separation;
    } else if (plan.moonCriterion === "lower") {
      error = distanceTo((radius + target.gap) * rad);
      result.contactErrorDeg = error;
      matches = vertical < 0 && error <= plan.contactToleranceDeg + epsilon;
    } else if (!plan.moonCriterion && !outline && plan.offsetXDeg === 0 && plan.offsetYDeg === 0) {
      // 판정 기준을 지정하지 않은 기존 호출의 중심 겹침 조건.
      matches &&= result.overlap;
    }
    result.aligned = matches;
    const filter = plan.phaseFilter;
    if (filter) {
      const light = position.light;
      const percent = light.fraction * 100;
      result.phaseExcluded = percent < filter.min || percent > filter.max ||
        !!filter.trend && light.trend !== filter.trend;
    }
    const angle = plan.moonCriterion === "lower" ? -Math.PI / 2 : result.contact?.angle;
    const light = angle !== undefined ? position.light : undefined;
    if (angle !== undefined && light) {
      result.brightContact = light.angle === null ? light.fraction === 1 :
        Math.cos(light.angle - angle) > 1e-12;
    }
  }
  if (planetFor(plan.target) && altitude <= 0) return { result: { ...result, state: "지평선 이하" } };
  if (!inDirection(site.az, plan.direction, plan.dateDirection))
    return { result: { ...result, state: "방향 불일치" } };
  const inside = forward > 0 && result.frame !== "중심 화면 밖" && !(outline && result.frame === "원반 일부 잘림");
  return { result, matches, error: inside && matches ? error : undefined };
}

// 한 노출의 고정된 전경 축에 각 점만 투영한다. 별 사이를 잇는 선은 검사하지 않는다.
export function inspectStars(plan, site, date, reference) {
  const rows = [plan, ...plan.stars].map((star, index) => {
    const position = index ? skyPosition({ ...star, target: "custom" }, site, date) : reference;
    const { azimuth: az, altitude: alt } = position;
    const { frame } = pointGeometry(plan, site, position).result;
    let terrain, building;
    if (site.scene) {
      terrain = site.scene.starTerrain?.(az, alt) ?? "자료 부족";
      building = buildingRay(site.scene, { az, alt }).state;
    } else if (site.buildingTrace) {
      terrain = "자료 부족";
      building = site.buildingTrace(az, alt, skyLimit(site), false).state;
    } else {
      const { trace, far } = centerTrace(site, az, alt, false);
      terrain = far || trace.range === "경계" ? "자료 부족" : trace.state;
      building = site.height.fujiRay?.(site, az, alt, skyLimit(site))?.state ?? "자료 부족";
    }
    const role = index ? star.role : "reference";
    return { name: star.targetName.trim(), role, az, alt, frame, terrain, building };
  });
  const required = rows.filter(row => row.role !== "optional");
  const cut = required.find(row => row.frame !== "화면 안");
  const blocked = required.find(row => row.terrain === "가림" || row.building === "가림");
  const missing = required.find(row => row.terrain !== "통과" || row.building !== "통과");
  const cause = cut ?? blocked ?? missing;
  const reason = cut ? "화면 밖" : blocked ? (blocked.terrain === "가림" ? "지형 가림" : "건물 가림")
    : missing ? (missing.terrain !== "통과" ? "지형 미확인" : "건물 미확인") : "";
  return { rows, reason: cause ? `${cause.name} · ${reason}` : "",
    state: cut ? "별 잘림" : blocked ? "천체 가림" : missing ? "자료 부족" : "통과" };
}

export function alignment(plan, site, date, position, columns = []) {
  const result = referenceAlignment(plan, site, date, position, columns);
  if (plan.target !== "custom" || !plan.stars?.length || !site.observer ||
      site.foreground !== "통과" || result.state === "방향 불일치" ||
      !centerMatches(centerLimits(plan), Math.abs(result.x - plan.offsetXDeg), Math.abs(result.y - plan.offsetYDeg)))
    return result;
  const group = inspectStars(plan, site, date, result);
  result.group = group;
  if (group.state !== "통과") {
    result.state = group.state;
    delete result.error;
  } else if (site.trace?.range === "경계") {
    result.state = "자료 부족";
    delete result.error;
  }
  return result;
}

function referenceAlignment(plan, site, date, position, columns) {
  if (!site.observer) return { state: site.foreground };
  const { result, matches, error } = pointGeometry(plan, site, position ?? skyPosition(plan, site, date), columns);
  if (result.state !== "불일치") return result;
  const { azimuth, altitude, radiusDeg: radius, target } = result;
  const h = altitude * rad;
  const moon = plan.target === "moon";
  const outline = plan.mode === "outline" && (moon || result.ellipse !== null);
  if (site.scene) {
    const contact = moon && matches && (plan.moonCriterion === "lower" || plan.moonCriterion === "disk");
    const check = buildingCheck(site.scene, result, outline, contact, false);
    result.buildings = check;
    if (site.foreground !== "가림" && check.state !== "통과") return { ...result, state: check.state };
  }
  if (site.foreground !== "통과") {
    result.state = site.foreground === "가림" ? "전경 가림" : site.foreground;
    return result;
  }
  if (error === undefined) return result;
  const overlap = moon && result.overlap;
  const limit = skyLimit(site);
  // 타원 전체 모드는 화각 검사 후 중심선과 윤곽을 함께 처리한다.
  const contact = moon && plan.moonCriterion === "lower";
  const rays = moon && outline ? [-1, -0.5, 0, 0.5, 1] : contact ? [0] : [];
  const inspected = [];
  function inspect(az, alt, trace) {
    inspected.push([az, alt]);
    if (site.height.fujiRay) {
      const ray = site.height.fujiRay(site, az, alt, limit);
      const previous = result.fujiBuilding;
      if (!previous || previous.state === "통과" || ray.hit && (!previous.hit || ray.hit.distance < previous.hit.distance)) {
        result.fujiBuilding = ray;
      }
    }
    return sight(site, az, alt, limit, overlap || contact, site.errorM, trace);
  }
  const sky = !moon && outline ? ellipseOutline(plan, site, azimuth, h,
    (azimuth - site.az) * rad, site.alt * rad, limit, result.ellipse, framing(plan), inspect)
    : site.scene ? {} : { trace: inspect(azimuth, altitude) };
  if (sky.state) return { ...result, ...sky, frame: sky.state };
  const state = contact ? target.gap ? "아래 간격 일치" : "아래 접촉" : overlap ? "전경 겹침" : "일치";
  const excluded = result.phaseExcluded || plan.brightOnly && result.brightContact === false;
  if (site.scene) return excluded ? result : { ...result, state, error };
  for (const t of rays) {
    const az = t === 0 ? azimuth : azimuth + t * radius / Math.cos(h);
    const alt = altitude - radius * Math.sqrt(1 - t * t);
    inspect(az, alt, sky.trace);
  }
  if (result.fujiBuilding?.hit) return { ...result, state: "천체 가림", trace: sky.trace };
  const { trace, far } = extendSight(site, sky.trace, inspected);
  if (trace.state !== "통과") {
    return { ...result, state: trace.state === "가림" ? "천체 가림" : trace.state, trace };
  }
  if (result.fujiBuilding?.state === "자료 부족") return { ...result, state: "자료 부족", trace };
  if (excluded) return { ...result, skyTrace: trace, far };
  return { ...result, skyTrace: trace, far, state: state + (far ? " · 원거리 미확인" : ""), error };
}
