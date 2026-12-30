import { inside } from "./access.js";
import { expand } from "./studio-model.js";

// Z15 벡터 타일. 수면의 안쪽 고리는 섬으로 남긴다. 길까지의 거리는 접근 허가와 별개다.
const extent = 4096;
const count = 2 ** 15;
const rad = Math.PI/180;
const limitM = 250;

function nearest2(line, x, y, best) {
  let ax = line[0] - x, ay = line[1] - y;
  for (let i=2; i<line.length; i+=2) {
    const bx = line[i]-x, by = line[i+1]-y;
    const dx = bx-ax, dy = by-ay, distance2 = dx*dx+dy*dy;
    const t = distance2 ? Math.max(0,Math.min(1,-(ax*dx+ay*dy)/distance2)) : 0;
    best = Math.min(best,(ax+t*dx)**2+(ay+t*dy)**2);
    ax = bx;
    ay = by;
  }
  return best;
}

export function groundAt(cells, [lat,lon]) {
  if (!cells || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const u = (lon+180)/360*count, v = (1-Math.asinh(Math.tan(lat*rad))/Math.PI)*count/2;
  const i = Math.floor(u), j = Math.floor(v);
  const here = cells[i+"/"+j];
  if (!here) return;
  const p = [(u-i)*extent, (v-j)*extent];
  const water = here[0].some(rings =>
    rings.reduce((hit,ring) => hit !== inside(ring,p), false));
  if (water) return {water};
  const metres = Math.cos(lat*rad)*2*Math.PI*6378137/(count*extent);
  const limit = limitM/metres;
  let best = Infinity, missing = Infinity;
  // 검사 원과 만나는 이웃 타일도 포함한다. 자료 끝에서 더 가까운 길을 놓칠 수 있다.
  for (let a=i-1; a<=i+1; a++) for (let b=j-1; b<=j+1; b++) {
    const x = (u-a)*extent, y = (v-b)*extent;
    const edge = Math.max(0,-x,x-extent)**2+Math.max(0,-y,y-extent)**2;
    if (edge > Math.min(limit**2,best)) continue;
    const tile = cells[a+"/"+b];
    if (!tile) missing = Math.min(missing,edge);
    else for (const line of tile[1]) best = nearest2(line,x,y,best);
  }
  if (Number.isFinite(missing) && missing <= best) return { water };
  return { water, roadM:best <= limit**2 ? Math.round(Math.sqrt(best)*metres) : Infinity };
}

export function roadLabel(ground) {
  if (ground?.water) return "지도상 수면";
  if (!ground) return "수면·길 미확인";
  if (ground.roadM === Infinity) return limitM + " m 안에 길 표시 없음";
  return Number.isFinite(ground.roadM) ? "길까지 약 " + ground.roadM + " m" : "길 거리 미확인";
}

let surface;
export async function loadGround(signal) {
  signal.throwIfAborted();
  if (surface) return surface;
  try {
    const source = await expand("ground",AbortSignal.any([signal,AbortSignal.timeout(12000)]));
    const cells = await source.json();
    signal.throwIfAborted();
    if (cells && Object.keys(cells).length === 1094) {
      surface = cells;
      return cells;
    }
  } catch {
    signal.throwIfAborted();
  }
}