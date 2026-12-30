import { chordPoint, displacement, foregroundAngles, framing } from "./alignment.mjs";
import { pixel, rayPosition } from "./alignment.js";
import { hasPointTiles, pointTile } from "./fuji-point.js";
import { inFuji, fujiBounds } from "./fuji-search.js";
import { axis, rad } from "./studio-plan.js";
import { initData, dem, db, surroundings } from "./studio-model.js";
import { mountain, paintSky, disk } from "./studio-photo.js";

const examples = [
  { id:"west", lat:35.34204, lon:138.56142, ground:667.3, name:"다누키호" },
  { id:"north", lat:35.51, lon:138.77, ground:830.5, name:"가와구치호 쪽" },
  { id:"east", lat:35.345, lon:138.85, ground:880, name:"야마나카호 쪽" },
  { id:"south", lat:35.225, lon:138.614, ground:122.9, name:"후지노미야" },
];
const width = 2 ** 23;
const xy = (lat, lon) => [
  (lon + 180) / 360 * width,
  (1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) * width / 2,
];
let patch, draft, example, controller, initial;
const tiles = fujiBounds.map(([w,s,e,n]) => [...pixel(n,w,15), ...pixel(s,e,15)]);

// 정상부는 시작 화면의 표고를 공유한다. 그 밖은 선택점 주변 자료만 조합한다.
async function neighborhood(x, y, pack, signal) {
  const radius = pack ? 5 : 2, span = radius*2 + 1;
  const left = (x >> 8) - radius, top = (y >> 8) - radius;
  const w = span * 256, arr = new Float32Array(w * w).fill(NaN);
  const pending = [];
  for (let j=0; j<span; j++) for (let i=0; i<span; i++) {
    const a = left+i, b = top+j;
    if (tiles.some(([x0,y0,x1,y1]) => a >= x0>>8 && a <= x1>>8 && b >= y0>>8 && b <= y1>>8))
      pending.push([i,j]);
  }
  async function worker() {
    while (pending.length) {
      signal.throwIfAborted();
      const [i,j] = pending.pop();
      const rgb = await pointTile(left+i, top+j, pack, signal);
      if (!rgb) continue;
      for (let k=0; k<65536; k++) {
        if (!rgb[k*3+2]) continue;
        arr[(j*256 + (k>>8))*w + i*256 + (k&255)] = (rgb[k*3]*256 + rgb[k*3+1]) * .4;
      }
    }
  }
  await Promise.all(Array.from({length:4}, worker));
  return { x:left*256+.5, y:top*256+.5, w, h:w, arr };
}

function contains(area, x, y, pad) {
  return area && x >= area.x + pad && y >= area.y + pad &&
    x < area.x + area.w - pad && y < area.y + area.h - pad;
}

export async function prepareSketch(plan, pack, transfer, refresh) {
  controller?.abort();
  if (plan?.foreground !== "mountain" || !inFuji(plan.latitude,plan.longitude)) return;
  controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
  const [x,y] = xy(plan.latitude,plan.longitude);
  const margin = pack ? 1030 : 300;
  // 검색용 자료가 넓어져도 이미 그린 목표 구도의 DEM 범위 유지
  if (draft && (draft.x !== x || draft.y !== y)) draft = undefined;
  if (contains(patch, x, y, margin)) return;
  try {
    if (!initial) initial = initData(AbortSignal.timeout(20000)).catch(() => { initial = null; });
    await initial;
    signal.throwIfAborted();
    const summit = dem && { ...dem, x:dem.x + db.map.origin[0]*256, y:dem.y + db.map.origin[1]*256 };
    if (transfer && db) {
      const p = db.targets[transfer.target].points.find(s => s.i === transfer.site);
      if (p && !p.lake) example = { ...p, name:"다누키호", point:transfer.plan };
    }
    if (contains(summit,x,y,margin)) patch = summit;
    else if (pack || hasPointTiles()) {
      const area = await neighborhood(x,y,pack,signal);
      signal.throwIfAborted();
      patch = area;
    } else patch = summit;
  } catch {
    if (signal.aborted) return;
    if (!contains(patch,x,y,20)) patch = undefined;
  }
  refresh();
}

// 기준점에서의 역방위와 카메라에서 보는 방위는 자오선 수렴만큼 다르다.
export function orbitCamera(point, camera, az) {
  const distance = displacement([camera.lat,camera.lon],point).metres;
  if (!(distance >= 1) || !Number.isFinite(az)) return;
  let back = az + 180;
  for (let i=0; i<4; i++) {
    const ll = chordPoint(point,back,distance);
    if (!ll) return;
    const delta = (displacement(ll,point).bearing - az + 540) % 360 - 180;
    if (Math.abs(delta) < .00001)
      return { ...camera, lat:ll[0], lon:ll[1], name:"직접 회전" };
    back -= delta;
  }
}

// 선택점 부근의 능선이 시선보다 뚜렷이 높을 때만 주의 표시. 후보 판정에는 쓰지 않는다.
function nearerRidge(plan, sample) {
  const { lat, lon, distance, ground, tripodM, patch } = sample;
  const target = {lat:plan.latitude,lon:plan.longitude};
  const phi = target.lat*rad, to = lat*rad, delta = (lon-target.lon)*rad;
  const bearing = Math.atan2(Math.sin(delta)*Math.cos(to),
    Math.cos(phi)*Math.sin(to)-Math.sin(phi)*Math.cos(to)*Math.cos(delta));
  const earth = 6371000;
  for (let d=16; d<distance-16; d+=8) {
    const p = rayPosition(target,bearing,d/earth);
    const [x,y] = xy(p.lat,p.lon);
    if (!contains(patch,x,y,1)) break;
    const z = patch.arr[Math.round(y-patch.y)*patch.w + Math.round(x-patch.x)]/4;
    const line = plan.elevationM + (ground+tripodM-plan.elevationM)*d/distance - d*(distance-d)/(2*earth);
    if (z > line+12) return true;
  }
  return false;
}

export function previewFor(plan, site, view = {}) {
  if (plan.foreground !== "mountain" || plan.shape || !inFuji(plan.latitude,plan.longitude)) return;
  const [x,y] = xy(plan.latitude,plan.longitude);
  if (!contains(patch, x,y, 20)) return;
  if (!site && (draft?.x !== x || draft.y !== y)) draft = { x,y,patch };
  const point = [plan.latitude,plan.longitude];
  const stored = !view.side && example?.point.latitude === plan.latitude && example.point.longitude === plan.longitude;
  const range = p => displacement(point,[p.lat,p.lon]).metres;
  const coincident = examples.find(p => range(p) < 1)?.id;
  const preferred = stored && range(example) >= 1 ? example : examples.find(p => p.id === view.side && p.id !== coincident);
  const available = examples.filter(p => range(p) > 2500);
  const base = site ?? preferred ??
    available.sort((a,b) => {
      const side = p => {
        const north = p.lat - 35.3628, east = (p.lon - 138.7309)*.815;
        return (north*(plan.latitude-35.3628)+east*(plan.longitude-138.7309)*.815)/Math.hypot(north,east);
      };
      return side(b)-side(a);
    })[0];
  const camera = !site && base && Number.isFinite(view.az) ? orbitCamera(point,base,view.az) : base;
  if (!camera || !Number.isFinite(camera.ground)) return;
  const {lat, lon, tripodM = 1.6} = camera;
  let ground = camera.ground;
  const orbit = !site && Number.isFinite(view.az);
  let estimated = orbit;
  if (orbit && surroundings) {
    const [x,y] = xy(lat,lon);
    const col = Math.round((x-surroundings.x)/surroundings.step);
    const row = Math.round((y-surroundings.y)/surroundings.step);
    const z = surroundings.arr[row*surroundings.w+col];
    if (col>=0 && col<surroundings.w && row>=0 && row<surroundings.h && Number.isFinite(z)) {
      ground = z/4;
      estimated = false;
    }
  }
  const {bearing, altitude} = foregroundAngles(plan,lat,lon,ground+tripodM);
  const distance = displacement([lat,lon],point).metres;
  if (!(distance >= 1) || !Number.isFinite(altitude)) return;
  const sample = { lat, lon, ground, tripodM, pos:xy(lat,lon), az:bearing, alt:altitude, distance, patch:site ? patch : draft.patch, surroundings };
  return { sample, name:site ? "선택 촬영지" : camera.name, estimated, coincident,
    behind: !site && !estimated && nearerRidge(plan,sample) };
}

// 전경에서 벗어난 광축과 카메라 회전을 센서 좌표와 같은 변환으로 계산한다.
export function landscape(ctx, plan, preview, quality) {
  const p = preview.sample;
  const lens = framing(plan);
  const [right, up, forward] = lens.inverse(0,0,1);
  const h = p.alt * rad, s = Math.sin(h), c = Math.cos(h);
  const yaw = Math.atan2(right,forward*c-up*s);
  const tilt = Math.asin(Math.max(-1,Math.min(1,forward*s+up*c)));
  const [vx, vy] = lens.rotate(0,c,s);
  const roll = Math.atan2(vx,vy);
  const cr = Math.abs(Math.cos(roll)), sr = Math.abs(Math.sin(roll));
  const w = plan.sensorWidthMm, height = plan.sensorHeightMm;
  const span = Math.max(w*cr + height*sr, 1.5*(w*sr+height*cr));
  const focal = 36 * plan.focalLengthMm / span;
  const view = { ...p, az:p.az + yaw/rad, alt:(tilt - axis(focal).b)/rad };
  const image = mountain(view, focal, quality);
  const width = ctx.canvas.width * span / w;
  ctx.save();
  ctx.translate(ctx.canvas.width/2,ctx.canvas.height/2);
  ctx.rotate(roll);
  if (preview.light === "밤") ctx.filter = "brightness(0.69) saturate(0.85)";
  ctx.drawImage(image,-width/2,-width/3,width,width*2/3);
  ctx.restore();
}

export function scene(ctx, plan, preview, point, radius = .26, quality = 840) {
  const {width:w,height:h} = ctx.canvas;
  ctx.drawImage(paintSky(1200,800,preview.light),0,0,w,h);
  if (point) {
    const x = (point[0]/plan.sensorWidthMm+.5)*w, y = (point[1]/plan.sensorHeightMm+.5)*h;
    const r = Math.min(2*w, plan.focalLengthMm * w * Math.tan(radius*rad) / plan.sensorWidthMm);
    if (plan.target === "moon" && r>0 && x>=-r && y>=-r && x<=w+r && y<=h+r) disk(ctx,x,y,r);
  }
  landscape(ctx,plan,preview,quality);
}
