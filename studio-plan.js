import { framing } from "./alignment.mjs";
import { surveyGrid, samplePosition } from "./alignment.js";
import { fujiExample, exampleCenter } from "./shot-search.js";

export const targets = [
  { name: "후지산 남서 사면", latitude: 35.3579237, longitude: 138.7262321, elevationM: 3587.7 },
  { name: "후지산 검봉 부근", latitude: 35.3607936, longitude: 138.7273049, elevationM: 3774.2 },
  { name: "후지산 서쪽 능선", latitude: 35.3632435, longitude: 138.7264037, elevationM: 3694.4 },
];

export const lenses = [105, 200, 300];
export const validLens = l => Number.isFinite(l) && l >= 18 && l <= 600;
export const formats = [
  [0, 2.3, "일직선"],
  [0, 0.28, "바짝 붙이기"],
  [1.5, 1.5, "오른쪽"],
];
export const defaultShot = { target: 0, x: 0, y: 2.3, lens: 200 };
export const upper = 0.59;
export const rad = Math.PI / 180;
export const fov = (l) => (Math.atan(18 / l) * 2) / rad;
export const time = (m) =>
  String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

// 풀프레임 3:2. 지평 기준 좌우·상하 각을 카메라의 상향 기울기로 회전
export function axis(l) {
  const b = Math.atan(((upper - 0.5) * 24) / l);
  return { b, cos: Math.cos(b), sin: Math.sin(b) };
}

export function project(x, y, l) {
  const a = axis(l),
    z = Math.tan(y * rad),
    depth = a.cos + z * a.sin;
  return [0.5 + ((l / 36) * Math.tan(x * rad)) / depth, 0.5 - ((l / 24) * (z * a.cos - a.sin)) / depth];
}

export function unproject(u, v, l) {
  const a = axis(l),
    h = ((0.5 - v) * 24) / l,
    den = a.cos - a.sin * h;
  return [Math.atan(((u - 0.5) * 36) / l / den) / rad, Math.atan((a.sin + a.cos * h) / den) / rad];
}

// 화각을 바꿔도 목표 간격은 유지한다. 사용자가 요청하면 달 가장자리까지 넣는다.
export function fitBody(plan, x = plan.offsetXDeg, y = plan.offsetYDeg) {
  const { sensorWidthMm:w, sensorHeightMm:h, focalLengthMm:f } = plan;
  const radius = plan.target === "moon" ? f*Math.tan(.29*Math.PI/180) : 0;
  let lens = framing(plan);
  const fits = (t, margin, size) => {
    const q = lens.project(x*t,y*t);
    return q && Math.abs(q[0]) + size <= w*margin && Math.abs(q[1]) + size <= h*margin;
  };
  const outside = !fits(1,.5,0);
  if (!outside && fits(1,.5,radius)) return {outside};
  if (radius >= .48*Math.min(w,h)) return {outside, tooLarge:true};
  const recenter = !fits(0,.48,radius);
  if (recenter) lens = framing({...plan,frameX:50,frameY:50});
  let low = 0, high = 1;
  for (let i=0; i<28; i++) {
    const t = (low + high)/2;
    if (fits(t,.48,radius)) low = t;
    else high = t;
  }
  return {outside, recenter, offsets:[x,y].map(v => +(v*low).toFixed(5))};
}

export function fitAngle(x, y, l) {
  const [u, v] = project(x, y, l);
  return Math.abs(x) < 90 && Math.abs(y) < 90 && u >= 0 && u <= 1 && v >= 0 && v <= 1;
}

export function linkToPlan(s, check = false) {
  const params = new URLSearchParams({
    from: "studio",
    ridge: s.target,
    lens: s.lens,
    x: s.x,
    y: s.y,
    minute: s.minute,
  });
  const camera = s.list?.find((row) => row.site.i === s.sel)?.site;
  if (s.sel != null) params.set("site", s.sel);
  if (camera) params.set("eye", (camera.ground + 1.6).toFixed(2));
  if (check) params.set("example", "fuji-moon");
  return "plan.html?" + params;
}

export function fujiPlan({target, lens, x, y, minute = 1079} = defaultShot) {
  const basic = fujiExample("moon");
  const point = { ...basic.options.points[0], ...targets[target] };
  return {
    ...basic,
    ...point,
    options: { mode: "single", editing: 1, nextId: 2, points: [point] },
    focalLengthMm: lens,
    frameY: upper * 100,
    frameX: 50,
    startTime: time(minute),
    offsetXDeg: x,
    offsetYDeg: y,
  };
}

// 현장 좌표나 저장된 계획을 URL로 전송하지 않고 공개 예시의 격자 번호만 허용
export function studioTransfer(query) {
  if (
    query.get("from") !== "studio" ||
    query.has("new") ||
    query.has("import") ||
    (query.has("example") && query.get("example") !== "fuji-moon")
  )
    return;
  const number = (key) => (query.get(key)?.trim() ? Number(query.get(key)) : NaN);
  const target = number("ridge"),
    lens = number("lens"),
    x = number("x"),
    y = number("y");
  const minute = number("minute"),
    site = number("site");
  if (
    !Number.isInteger(target) ||
    !targets[target] ||
    !validLens(lens) ||
    !Number.isInteger(minute) ||
    minute < 1050 ||
    minute > 1109 ||
    !fitAngle(x, y, lens)
  )
    return;
  const plan = fujiPlan({target,lens,x,y,minute});
  let center = exampleCenter("moon");
  if (Number.isInteger(site) && site >= 0 && site < 273) {
    const offsets = surveyGrid((east, south) => [east, south], 250);
    for (let v = -6; v <= 6; v++)
      for (let u = -10; u <= 10; u++) {
        if (u % 2 || v % 2) offsets.push([u * 125, v * 125]);
      }
    center = samplePosition(...center, ...offsets[site]);
    const eye = number("eye");
    if (eye > 300 && eye < 1800) plan.cameraM = eye;
  }
  return { plan, center, site, target };
}
