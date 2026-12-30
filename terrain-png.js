// 배포본의 8비트 RGB 원본 복원. 캔버스의 색 변환과 보간 방지
const stride = 256 * 3;

function paeth(a, b, c) {
  const x = Math.abs(b - c), y = Math.abs(a - c), z = Math.abs(a + b - 2 * c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}

async function decodeRgbPng(bytes, signal, invalid) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 57 || bytes.length > 512 * 1024) throw invalid;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
      view.getUint32(16) !== 256 || view.getUint32(20) !== 256 ||
      view.getUint32(24) !== 0x08020000 || bytes[28] !== 0) throw invalid;

  // ZIP 전체는 가져올 때 해시 검증. IDAT 조각은 하나의 zlib 스트림
  const parts = [];
  let offset = 33;
  while (offset + 12 <= bytes.length && view.getUint32(offset + 4) === 0x49444154) {
    const size = view.getUint32(offset);
    if (offset + 12 + size > bytes.length) throw invalid;
    parts.push(bytes.subarray(offset + 8, offset + 8 + size));
    offset += size + 12;
  }
  if (!parts.length || offset + 12 !== bytes.length || view.getUint32(offset) !== 0 ||
      view.getUint32(offset + 4) !== 0x49454e44) throw invalid;

  const rows = new Uint8Array((stride + 1) * 256);
  // 페이지 전환 중에도 임시 Blob URL 없이 표고 타일 조각을 순서대로 전달한다.
  const stream = new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
  const reader = stream.pipeThrough(new DecompressionStream("deflate"), { signal }).getReader();
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (length + value.length > rows.length) {
      await reader.cancel();
      throw invalid;
    }
    rows.set(value, length);
    length += value.length;
  }
  signal?.throwIfAborted();
  if (length !== rows.length) throw invalid;
  const rgb = new Uint8Array(stride * 256);
  for (let i = 0, j = 0; i < length;) {
    const filter = rows[i++];
    if (filter > 4) throw invalid;
    for (let x = 0; x < stride; x++, j++) {
      const a = x >= 3 ? rgb[j - 3] : 0;
      const b = j >= stride ? rgb[j - stride] : 0;
      const c = j >= stride && x >= 3 ? rgb[j - stride - 3] : 0;
      const delta = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b :
        filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
      rgb[j] = rows[i++] + delta;
    }
  }
  return rgb;
}

// 후지산 ZIP의 Z15 표고 PNG: B 채널 5=DEM5A, 10=DEM10B 보완.
export async function decodeTerrain(bytes, signal) {
  const invalid = new Error("Z15 표고 PNG 형식 오류");
  const rgb = await decodeRgbPng(bytes, signal, invalid);
  for (let j = 2; j < rgb.length; j += 3) {
    if (rgb[j] !== 0 && rgb[j] !== 5 && rgb[j] !== 10) throw invalid;
  }
  return rgb;
}

// 국토지리원 표고 PNG 타일: x = 2^16 R + 2^8 G + B, x=2^23 결측, 해발 m = (x 또는 x-2^24) × 0.01.
export async function decodeGsiTerrain(bytes, signal) {
  const invalid = new Error("GSI 표고 PNG 형식 오류");
  const rgb = await decodeRgbPng(bytes, signal, invalid);
  const cells = new Float64Array(256 * 256);
  for (let i = 0, j = 0; i < cells.length; i++, j += 3) {
    const value = rgb[j] << 16 | rgb[j + 1] << 8 | rgb[j + 2];
    if (value === 0x800000) cells[i] = NaN;
    else if (value < 0x800000) cells[i] = value * 0.01;
    else cells[i] = (value - 0x1000000) * 0.01;
  }
  return cells;
}
