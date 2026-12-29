const version = "1.0.0";
const name = `fuji-abcd-v${version}.zip`;
const metaKey = name + ".meta";
const hex = digest => Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
export const fujiRelease = Object.freeze({
  version, name,
  url: `https://github.com/taeback0827/astro-alignment-map/releases/download/fuji-data-v${version}/${name}`,
  bytes: 62319784,
  sha256: "797d4c353c0bdc007d5378a546ba0d403fa0a05f852d3111de8a95e974dc04d5",
});

// 구역 선택 시 탐색 중심. 접근 가능 여부는 별도 확인
const centers = {
  A: { lat: 35.338, lon: 138.6 },
  B: { lat: 35.51, lon: 138.77 },
  C: { lat: 35.345, lon: 138.85 },
  D: { lat: 35.225, lon: 138.614 },
};

// 해시가 일치한 배포본 전용. 주석 없는 ZIP32의 중앙 디렉터리와 로컬 헤더
async function openArchive(bytes, out) {
  const view = new DataView(bytes.buffer);
  const u16 = offset => view.getUint16(offset, true);
  const u32 = offset => view.getUint32(offset, true);
  const end = bytes.length - 22;
  const invalid = new Error("후지산 ZIP의 구역 정보나 지형·건물 색인을 읽을 수 없습니다.");
  if (u32(end) !== 0x06054b50) throw invalid;
  const decoder = new TextDecoder();
  const tiles = new Map();
  const compressed = new Map();
  let offset = u32(end + 16);
  async function readJSON(path, signal) {
    signal?.throwIfAborted();
    const data = compressed.get(path);
    if (!data) return null;
    try {
      const stream = new Blob([data]).stream();
      const result = await new Response(stream.pipeThrough(new DecompressionStream("deflate-raw"))).json();
      signal?.throwIfAborted();
      return result;
    } catch {
      signal?.throwIfAborted();
      throw new Error("ZIP 압축을 풀 수 없습니다. 최신 브라우저에서 다시 시도하세요.");
    }
  }
  for (let i = 0; i < u16(end + 10); i++) {
    if (u32(offset) !== 0x02014b50) throw invalid;
    const start = offset + 46;
    const path = decoder.decode(bytes.subarray(start, start + u16(offset + 28)));
    const local = u32(offset + 42);
    if (u32(local) !== 0x04034b50) throw invalid;
    const data = local + 30 + u16(local + 26) + u16(local + 28);
    const next = data + u32(offset + 20);
    const method = u16(offset + 10);
    if (method === 8 && (path === "manifest.json" || path === "buildings/index.json" ||
      /^buildings\/15\/\d+\/\d+\.geojson$/.test(path))) {
      compressed.set(path, bytes.subarray(data, next));
      out?.entries.set(path, [data, next]);
    } else if (method === 0 && /^terrain\/15\/\d+\/\d+\.png$/.test(path)) {
      tiles.set(path, bytes.subarray(data, next));
      out?.entries.set(path, [data, next]);
    }
    offset = start + u16(offset + 28) + u16(offset + 30) + u16(offset + 32);
  }
  const manifest = await readJSON("manifest.json");
  const index = await readJSON("buildings/index.json");
  if (index?.fields?.join() !== "x,y,zone_mask,features,west,south,east,north" ||
    !Array.isArray(index.tiles) || index.tiles.length !== manifest?.buildings?.tiles ||
    !index.tiles.every(([x, y]) => compressed.has(`buildings/15/${x}/${y}.geojson`))) throw invalid;
  if (manifest?.version !== version || tiles.size !== manifest.terrain?.tiles ||
    manifest.zones?.map(zone => zone.id).join("") !== "ABCD") throw invalid;
  if (out) {
    out.manifest = manifest;
    out.index = index;
  }

  return {
    manifest,
    zones: manifest.zones.map(zone => ({ ...zone, center: { ...centers[zone.id] } })),
    async readBuildingIndex(signal) {
      signal?.throwIfAborted();
      return structuredClone(index);
    },
    async readBuildings(x, y, signal) {
      signal?.throwIfAborted();
      if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
      const tile = await readJSON(`buildings/15/${x}/${y}.geojson`, signal);
      if (tile && (tile.type !== "FeatureCollection" || !Array.isArray(tile.features))) throw invalid;
      return tile;
    },
    async readTerrain(x, y, signal) {
      signal?.throwIfAborted();
      if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
      return tiles.get(`terrain/15/${x}/${y}.png`)?.slice() ?? null;
    },
  };
}

// 트랜잭션 완료 후에만 저장·삭제 성공으로 처리
function cache(mode, action, signal) {
  const timeout = AbortSignal.timeout(30000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  return new Promise((resolve, reject) => {
    stop.throwIfAborted();
    const request = indexedDB.open("astro-alignment-map-fuji", 1);
    let transaction;
    function cancel() {
      if (transaction) {
        // 커밋 직후에는 중단 불가. 완료 이벤트에서 결과 판정
        try { transaction.abort(); } catch { return; }
      }
      reject(stop.reason);
    }
    stop.addEventListener("abort", cancel, { once: true });
    request.onupgradeneeded = () => request.result.createObjectStore("packs");
    request.onerror = request.onblocked = () => {
      stop.removeEventListener("abort", cancel);
      reject(new Error("후지산 저장소를 열 수 없습니다."));
      request.onsuccess = () => request.result.close();
    };
    request.onsuccess = () => {
      const db = request.result;
      try {
        stop.throwIfAborted();
        transaction = db.transaction("packs", mode);
        const operation = action(transaction.objectStore("packs"));
        transaction.oncomplete = () => {
          stop.removeEventListener("abort", cancel);
          resolve(operation.result);
        };
        transaction.onabort = () => {
          stop.removeEventListener("abort", cancel);
          reject(transaction.error);
        };
      } catch (error) {
        stop.removeEventListener("abort", cancel);
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

async function load(file, restore, onProgress, signal) {
  signal?.throwIfAborted();
  if (!(file instanceof Blob) || file.size !== fujiRelease.bytes) {
    throw new Error(`파일 크기가 맞지 않습니다. ${name} 원본을 선택하세요.`);
  }
  if (!globalThis.crypto?.subtle) throw new Error("SHA-256 검증에는 HTTPS 또는 localhost가 필요합니다.");
  onProgress?.("후지산 ZIP 읽는 중", 5);
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new Error("후지산 ZIP을 읽을 수 없습니다. 파일을 다시 선택하세요.");
  }
  signal?.throwIfAborted();
  onProgress?.("SHA-256 확인 중", 35);
  let digest;
  try {
    digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  } catch {
    throw new Error("SHA-256 검증을 실행하지 못했습니다. 브라우저를 다시 열어 시도하세요.");
  }
  signal?.throwIfAborted();
  if (Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") !== fujiRelease.sha256) {
    throw new Error(`SHA-256이 일치하지 않습니다. ${name}을 다시 다운로드하세요.`);
  }
  onProgress?.("구역과 지형·건물 색인 읽는 중", 65);
  const out = restore ? undefined : { entries: new Map() };
  const pack = await openArchive(bytes, out);
  signal?.throwIfAborted();
  let warning = "";
  if (!restore) {
    onProgress?.("브라우저에 저장 중", 85);
    try {
      const rows = [...out.entries].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([path, [start, end]]) => [path, start, end]);
      const text = JSON.stringify([version, bytes.length, out.manifest, out.index, rows]);
      const hash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
      await cache("readwrite", store => {
        store.put(file, name);
        return store.put({ hash, text }, metaKey);
      }, signal);
    } catch {
      signal?.throwIfAborted();
      warning = "브라우저에 저장하지 못해 현재 화면에서만 사용합니다. 저장 공간과 사이트 설정을 확인하세요.";
    }
  }
  onProgress?.("후지산 자료 준비 완료", 100);
  return { ...pack, saved: !warning, warning };
}

export function importFujiPack(file, onProgress, signal) {
  return load(file, false, onProgress, signal);
}

// 가져올 때 검증한 색인과 오프셋을 그대로 써서 저장본을 다시 해시·복사하지 않는다.
// 전체 해시는 첫 화면 뒤 verify()에서 한 번 더 확인한다.
async function readStoredMeta(record) {
  if (!record || typeof record.text !== "string" || typeof record.hash !== "string" || !globalThis.crypto?.subtle) return null;
  let hash;
  try {
    hash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(record.text))));
  } catch {
    return null;
  }
  if (hash !== record.hash) return null;
  try {
    const [storedVersion, bytes, manifest, index, rows] = JSON.parse(record.text);
    if (storedVersion !== version || bytes !== fujiRelease.bytes || !Array.isArray(rows)) return null;
    const entries = new Map();
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 3 || typeof row[0] !== "string") return null;
      entries.set(row[0], [row[1], row[2]]);
    }
    return { version: storedVersion, bytes, manifest, index, entries };
  } catch {
    return null;
  }
}

async function metaMatchesBytes(file, meta) {
  const manifestRange = meta.entries.get("manifest.json");
  const indexRange = meta.entries.get("buildings/index.json");
  if (!manifestRange || !indexRange) return false;
  try {
    const manifest = await new Response(file.slice(manifestRange[0], manifestRange[1]).stream()
      .pipeThrough(new DecompressionStream("deflate-raw"))).json();
    const index = await new Response(file.slice(indexRange[0], indexRange[1]).stream()
      .pipeThrough(new DecompressionStream("deflate-raw"))).json();
    return JSON.stringify(manifest) === JSON.stringify(meta.manifest) &&
      JSON.stringify(index) === JSON.stringify(meta.index);
  } catch {
    return false;
  }
}

function verifyStored(file) {
  let pending;
  return () => pending ??= (async () => {
    if (!globalThis.crypto?.subtle) throw new Error("SHA-256 검증에는 HTTPS 또는 localhost가 필요합니다.");
    let bytes;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      throw new Error("후지산 ZIP을 읽을 수 없습니다. 파일을 다시 선택하세요.");
    }
    let digest;
    try {
      digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    } catch {
      throw new Error("SHA-256 검증을 실행하지 못했습니다. 브라우저를 다시 열어 시도하세요.");
    }
    if (hex(digest) !== fujiRelease.sha256) {
      throw new Error(`SHA-256이 일치하지 않습니다. ${name}을 다시 다운로드하세요.`);
    }
  })();
}

function storedPack(file, meta) {
  if (!meta || meta.version !== version || meta.bytes !== fujiRelease.bytes) return null;
  const { manifest, index, entries } = meta;
  if (!(entries instanceof Map) || !manifest || !index) return null;
  if (manifest.version !== version || manifest.zones?.map(zone => zone.id).join("") !== "ABCD" ||
    !Number.isInteger(manifest.terrain?.tiles) || !Number.isInteger(manifest.buildings?.tiles)) return null;
  let tiles = 0;
  for (const [path, range] of entries) {
    if (!Array.isArray(range) || range.length !== 2 || !Number.isInteger(range[0]) || !Number.isInteger(range[1]) ||
      range[0] < 0 || range[1] < range[0] || range[1] > file.size) return null;
    if (path.startsWith("terrain/")) tiles++;
  }
  if (tiles !== manifest.terrain.tiles) return null;
  if (index.fields?.join() !== "x,y,zone_mask,features,west,south,east,north" ||
    !Array.isArray(index.tiles) || index.tiles.length !== manifest.buildings.tiles ||
    !index.tiles.every(([x, y]) => entries.has(`buildings/15/${x}/${y}.geojson`))) return null;
  const invalid = new Error("후지산 ZIP의 구역 정보나 지형·건물 색인을 읽을 수 없습니다.");
  async function readBuildings(x, y, signal) {
    signal?.throwIfAborted();
    if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
    const range = entries.get(`buildings/15/${x}/${y}.geojson`);
    if (!range) return null;
    let tile;
    try {
      tile = await new Response(file.slice(range[0], range[1]).stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))).json();
      signal?.throwIfAborted();
    } catch {
      signal?.throwIfAborted();
      throw new Error("ZIP 압축을 풀 수 없습니다. 최신 브라우저에서 다시 시도하세요.");
    }
    if (tile && (tile.type !== "FeatureCollection" || !Array.isArray(tile.features))) throw invalid;
    return tile;
  }
  return {
    manifest,
    zones: manifest.zones.map(zone => ({ ...zone, center: { ...centers[zone.id] } })),
    async readBuildingIndex(signal) {
      signal?.throwIfAborted();
      return structuredClone(index);
    },
    readBuildings,
    async readTerrain(x, y, signal) {
      signal?.throwIfAborted();
      if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
      const range = entries.get(`terrain/15/${x}/${y}.png`);
      if (!range) return null;
      const slice = new Uint8Array(await file.slice(range[0], range[1]).arrayBuffer());
      signal?.throwIfAborted();
      return slice;
    },
  };
}

export async function restoreFujiPack(onProgress, signal) {
  let file;
  try {
    file = await cache("readonly", store => store.get(name), signal);
  } catch {
    signal?.throwIfAborted();
    throw new Error("저장된 후지산 자료를 확인할 수 없습니다. ZIP을 직접 선택하세요.");
  }
  if (file === undefined) return null;
  let meta;
  try {
    meta = await cache("readonly", store => store.get(metaKey), signal);
  } catch {
    signal?.throwIfAborted();
  }
  if (meta) {
    signal?.throwIfAborted();
    if (!(file instanceof Blob) || file.size !== fujiRelease.bytes) {
      throw new Error(`파일 크기가 맞지 않습니다. ${name} 원본을 선택하세요.`);
    }
    const parsed = await readStoredMeta(meta);
    signal?.throwIfAborted();
    const pack = parsed && storedPack(file, parsed);
    if (pack && await metaMatchesBytes(file, parsed) && !signal?.aborted) {
      onProgress?.("후지산 ZIP 읽는 중", 5);
      onProgress?.("SHA-256 확인 중", 35);
      onProgress?.("구역과 지형·건물 색인 읽는 중", 65);
      signal?.throwIfAborted();
      onProgress?.("후지산 자료 준비 완료", 100);
      return { ...pack, saved: true, warning: "", verify: verifyStored(file) };
    }
  }
  return load(file, true, onProgress, signal);
}

export async function deleteFujiPack() {
  try {
    await cache("readwrite", store => {
      store.delete(name);
      return store.delete(metaKey);
    });
  } catch {
    throw new Error("후지산 자료를 삭제하지 못했습니다. 브라우저의 사이트 저장 설정을 확인하세요.");
  }
}
