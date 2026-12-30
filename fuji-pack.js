const version = "1.0.0";
const name = `fuji-abcd-v${version}.zip`;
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
async function openArchive(bytes) {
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
      // 화면을 떠나도 Blob URL에 의존하지 않고 선택한 건물 타일만 해제한다.
      const stream = new Response(data).body.pipeThrough(new DecompressionStream("deflate-raw"), { signal });
      const result = await new Response(stream).json();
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
    } else if (method === 0 && /^terrain\/15\/\d+\/\d+\.png$/.test(path)) {
      tiles.set(path, bytes.subarray(data, next));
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
    terrainPaths: () => tiles.keys(),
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

async function verifiedArchive(file, onProgress, signal, restore = false) {
  signal?.throwIfAborted();
  const cachedBytes = restore && file instanceof ArrayBuffer;
  const validSize = cachedBytes ? file.byteLength === fujiRelease.bytes :
    file instanceof Blob && file.size === fujiRelease.bytes;
  if (!validSize) {
    throw new Error(`파일 크기가 맞지 않습니다. ${name} 원본을 선택하세요.`);
  }
  if (!globalThis.crypto?.subtle) throw new Error("SHA-256 검증에는 HTTPS 또는 localhost가 필요합니다.");
  onProgress?.("후지산 ZIP 읽는 중", 5);
  let bytes;
  try {
    bytes = new Uint8Array(cachedBytes ? file : await file.arrayBuffer());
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
  const pack = await openArchive(bytes);
  signal?.throwIfAborted();
  return { pack, buffer: bytes.buffer };
}

export async function readFujiPack(file, onProgress, signal) {
  const { pack } = await verifiedArchive(file, onProgress, signal);
  return pack;
}

async function saveArchive(file, buffer, signal) {
  const put = value => cache("readwrite", store => store.put(value, name), signal);
  try {
    await put(file);
  } catch (error) {
    signal?.throwIfAborted();
    // 일부 WebKit은 Blob 저장을 거부한다. 원본을 다시 읽지 않고 확인한 바이트만 저장한다.
    if (!["UnknownError", "DataCloneError"].includes(error?.name)) throw error;
    await put(buffer);
  }
}

async function load(file, restore, onProgress, signal) {
  const { pack, buffer } = await verifiedArchive(file, onProgress, signal, restore);
  let warning = "";
  if (!restore) {
    onProgress?.("브라우저에 저장 중", 85);
    try {
      await saveArchive(file, buffer, signal);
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

export async function restoreFujiPack(onProgress, signal) {
  let file;
  try {
    file = await cache("readonly", store => store.get(name), signal);
  } catch {
    signal?.throwIfAborted();
    throw new Error("저장된 후지산 자료를 확인할 수 없습니다. ZIP을 직접 선택하세요.");
  }
  return file === undefined ? null : load(file, true, onProgress, signal);
}

export async function deleteFujiPack() {
  try {
    await cache("readwrite", store => store.delete(name));
  } catch {
    throw new Error("후지산 자료를 삭제하지 못했습니다. 브라우저의 사이트 저장 설정을 확인하세요.");
  }
}
