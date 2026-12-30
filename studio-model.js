import { defaultShot, fitAngle, targets, time } from "./studio-plan.js";

export const S = {
  ...defaultShot,
  stage: "edit",
  sel: 38,
  minute: 1079,
  guide: true,
  mapX: 811,
  mapY: 790,
  zoom: 1,
  list: [],
  near: null,
  order: "fit",
  exam: false,
  water: 0,
};
export let db;
export let dem, surroundings;
export const focus = () => db.targets[S.target];
export const selected = () => S.list.find((r) => r.site.i === S.sel) ?? S.list[0] ?? null;
export const site = () => selected()?.site ?? S.near?.p ?? focus().points.find((p) => !p.lake);
export const edit = () => S.stage === "edit";
export const trackIndex = (i) => String.fromCharCode(65 + i);
export const clamp = (x, l, h) => Math.max(l, Math.min(x, h));
export const coord = (p) => p.lat.toFixed(6) + ", " + p.lon.toFixed(6);
export const fixed = (n, d = 2) => Number(n.toFixed(d));

export function pointName(p) {
  const [x, y] = p.pos;
  const ns = y < 730 ? "북" : y > 799 ? "남" : "";
  const we = x < 751 ? "서" : x > 865 ? "동" : "";
  if (p.i === 38) return "다누키호 남쪽";
  if (p.i === 164) return "다누키호 동쪽";
  if (p.i === 186) return "다누키호 남서쪽";
  return "다누키호 " + (ns + we || "주변") + (ns || we ? "쪽" : "");
}

export function shiftText(x, y) {
  const angle = (n) => Math.abs(fixed(n)) + "°";
  return [
    Math.abs(x) < 0.005 ? "좌우 중앙" : (x < 0 ? "왼쪽 " : "오른쪽 ") + angle(x),
    Math.abs(y) < 0.005 ? "같은 높이" : (y < 0 ? "아래 " : "위 ") + angle(y),
  ].join(" · ");
}

// 프레임 순서: 좌우·상하(10⁻⁵도), 방위·고도(10⁻⁴도), 달 반지름(10⁻⁵도), 시선 판정
function matches(a, b, x, y) {
  return Math.abs(a - x) <= 0.200000001 && Math.abs(b - y) <= 0.200000001;
}

export function isGood(p, m) {
  const q = p.frames[m - db.start];
  return (
    !!q && q[5] === 1 && matches(q[0] / 1e5, q[1] / 1e5, S.x, S.y) && fitAngle(q[0] / 1e5, q[1] / 1e5, S.lens)
  );
}

export function solveView(x = S.x, y = S.y, lens = S.lens, tar = focus(), start = db.start) {
  let water = 0,
    near = null;
  const list = [];
  for (const p of tar.points) {
    let best = null;
    for (let j = 0; j < p.frames.length; j++) {
      const [xa, ya, az, alt, r, k] = p.frames[j];
      if (k !== 1) continue;
      const a = xa / 1e5,
        b = ya / 1e5;
      if (!fitAngle(a, b, lens)) continue;
      const e = Math.hypot(a - x, b - y),
        m = j + start;
      if (!p.lake && (!near || e < near.e)) near = { x: a, y: b, m, e, p };
      if (matches(a, b, x, y) && (!best || e < best.e)) {
        best = { site: p, m, e, a, b, az: az / 1e4, alt: alt / 1e4, r: r / 1e5 };
      }
    }
    if (!best) continue;
    if (p.lake) water++;
    else list.push(best);
  }
  list.sort((a, b) => a.e - b.e || a.site.road - b.site.road || a.m - b.m);
  return { list, water, near };
}

export function refresh(keep = false) {
  Object.assign(S, solveView());
  const chosen = keep ? selected() : S.list[0];
  S.sel = chosen?.site.i ?? null;
  S.minute = chosen?.m ?? S.near?.m ?? 1079;
}

export function windowText(p, m) {
  if (!isGood(p, m)) return "일치 시각 없음";
  let a = m,
    b = m;
  while (isGood(p, a - 1)) a--;
  while (isGood(p, b + 1)) b++;
  return a === b ? time(a) : time(a) + "–" + time(b);
}

export function atMinute() {
  const q = site()?.frames[S.minute - db.start];
  if (!q) return null;
  const [x, y, az, alt, r, k] = q;
  return { x: x / 1e5, y: y / 1e5, az: az / 1e4, alt: alt / 1e4, r: r / 1e5, k };
}

export async function expand(name, signal) {
  const response = await fetch("examples/fuji/" + name + ".bin", { signal });
  if (!response.ok) throw Error("지형 자료를 읽지 못했습니다.");
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream);
}

// 광각 배경은 지도 배포 때 축소한 네 구역 표고다. 후보 판정에는 쓰지 않는다.
async function readSurroundings() {
  const width = 2 ** 23;
  if (typeof document === "undefined" || !document.querySelector('meta[name="fuji-surroundings"][content="1"]')) return;
  const response = await expand("surroundings",AbortSignal.timeout(4500));
  const data = await response.arrayBuffer();
  const [x,y,w,h,step] = new Int32Array(data,0,5);
  if (x<0 || y<0 || w<1 || h<1 || step!==16 || x+w*step > width || y+h*step > width ||
      20 + w*h*2 !== data.byteLength) throw Error("미리보기 표고 형식 오류");
  const arr = Float32Array.from(new Int16Array(data,20), n => n===-32768 ? NaN : n);
  return {x:x+step/2,y:y+step/2,w,h,step,arr};
}

export async function initData(signal) {
  const [samples, packed, area] = await Promise.all([
    expand("angles", signal).then((r) => r.json()),
    expand("summit", signal).then((r) => r.arrayBuffer()),
    readSurroundings().catch(() => undefined),
  ]);
  const [x, y, w, h] = new Int32Array(packed, 0, 4),
    arr = new Int16Array(packed, 16);
  if (
    w * h !== arr.length ||
    w < 32 ||
    h < 32 ||
    samples.date !== "2027-02-20" ||
    samples.start !== 1050 ||
    samples.end !== 1109 ||
    samples.targets.length !== targets.length ||
    samples.targets.some(
      (t, i) =>
        t.latitude !== targets[i].latitude ||
        t.longitude !== targets[i].longitude ||
        !t.points.length ||
        t.points.some((p) => p.frames.length !== 60),
    )
  )
    throw Error("지형 자료가 일치하지 않습니다.");
  for (let i = 0; i < h; i++)
    for (let j = 1; j < w; j++) {
      const k = i * w + j;
      arr[k] += arr[k - 1];
    }
  db = samples;
  surroundings = area;
  dem = { x: (x - db.map.origin[0]) * 256 + 0.5, y: (y - db.map.origin[1]) * 256 + 0.5, w, h, arr };
  if (area) dem.surroundings = { ...area, x:area.x-db.map.origin[0]*256, y:area.y-db.map.origin[1]*256 };
  refresh();
}
