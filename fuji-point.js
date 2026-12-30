import { decodeFujiTile, pixel } from "./alignment.js";
import { fujiRelease } from "./fuji-pack.js";
import { demPoint, inFuji } from "./fuji-search.js";

const directory = "fuji-v" + fujiRelease.version;
export const hasPointTiles = () => document.querySelector('meta[name="fuji-height"]')?.content === directory;

// 입력한 좌표를 셀 중심으로 이동하지 않고 Z15 셀의 표고만 읽는다.
export async function readFujiPoint(lat, lon, pack, signal) {
  if (!inFuji(lat, lon)) throw new Error("후지산 자료 범위 밖입니다. 지도에 표시한 구역 안을 눌러 주세요.");
  signal.throwIfAborted();
  const [x, y] = pixel(lat, lon, 15);
  const rgb = await pointTile(x >> 8, y >> 8, pack, signal);
  if (!rgb) throw new Error("이 위치에는 표고 타일이 없습니다.");
  const cell = ((y & 255) * 256 + (x & 255)) * 3;
  const elevation = (rgb[cell] * 256 + rgb[cell + 1]) / 10;
  const point = demPoint(lat, lon, elevation, { 5: "DEM5A", 10: "DEM10B" }[rgb[cell + 2]]);
  if (!point) throw new Error("이 셀의 표고가 비어 있습니다. 가까운 다른 지점을 눌러 주세요.");
  return point;
}

export async function pointTile(col, row, pack, signal) {
  let bytes;
  if (pack) bytes = await pack.readTerrain(col, row, signal);
  else {
    if (!hasPointTiles()) throw new Error("후지산 ZIP을 불러온 뒤 위치를 선택하세요.");
    try {
      const response = await fetch(directory + "/" + col + "/" + row + ".png", {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (!response.ok) throw new Error();
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      signal.throwIfAborted();
      throw new Error("표고를 읽지 못했습니다. 다시 시도하거나 전체 자료로 읽어 보세요.");
    }
  }
  if (!bytes) return;
  const rgb = await decodeFujiTile(bytes, col, row, signal);
  signal.throwIfAborted();
  return rgb;
}
