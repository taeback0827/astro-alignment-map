import { planetDateError, planetFor } from "./planets.mjs";

// 북쪽 기준 시계방향 방위각, 지구 고정 직교좌표(m), 지평선 굴절 미적용.
const rad = Math.PI / 180;
const epsilon = 1e-7; // 도 단위의 재투영 반올림 오차
export const minCandidateAltitude = -1.1; // 전경 기준 대표 후보 탐색 하한(도)
const a = 6378137, b = 6356752.314245;
const dot = (p, q) => p[0]*q[0] + p[1]*q[1] + p[2]*q[2];
const add = (p, q, t=1) => [p[0]+q[0]*t, p[1]+q[1]*t, p[2]+q[2]*t];
const unit = p => p.map(v => v / Math.hypot(...p));
const cross = ([x,y,z],[X,Y,Z]) => [y*Z-z*Y, z*X-x*Z, x*Y-y*X];
const deg = v => v / rad;

// 전경을 향한 좌표계에서 상하 회전 후 좌우 회전한다. 전경 (0,0,1)이
// 센서의 지정 위치에 맺히도록 좌우 회전에 따른 깊이 변화까지 반영한다.
const framings = new WeakMap();

export function framing(plan) {
  const { frameX = 50, frameY = 50, sensorWidthMm, sensorHeightMm, focalLengthMm: focal, rollDeg = 0 } = plan;
  // 뒤에서 본 카메라의 시계 방향이 양수다. 지정한 전경 위치를 먼저 수평 좌표로 되돌린다.
  const cached = framings.get(plan);
  if (cached && Object.is(cached.frameX, frameX) && Object.is(cached.frameY, frameY) &&
      Object.is(cached.sensorWidthMm, sensorWidthMm) && Object.is(cached.sensorHeightMm, sensorHeightMm) &&
      Object.is(cached.focal, focal) && Object.is(cached.rollDeg, rollDeg))
    return cached.lens;
  const roll = rollDeg * rad;
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const u = (frameX / 100 - 0.5) * sensorWidthMm;
  const v = (frameY / 100 - 0.5) * sensorHeightMm;
  const yaw = Math.atan((cr * u - sr * v) / focal);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pitch = Math.atan((sr * u + cr * v) * c / focal);
  const a = Math.cos(pitch), b = Math.sin(pitch);
  function rotate(x, y, z) {
    const depth = b * y + a * z;
    const right = c * x + s * depth, up = a * y - b * z;
    return [cr * right - sr * up, sr * right + cr * up, c * depth - s * x];
  }
  function inverse(x, y, z) {
    const right = cr * x + sr * y, up = cr * y - sr * x;
    const depth = c * z + s * right;
    return [c * right - s * z, a * up + b * depth, a * depth - b * up];
  }
  function project(x, y) {
    if (Math.abs(x) >= 90 || Math.abs(y) >= 90) return;
    const [u, v, z] = rotate(Math.tan(x * rad), Math.tan(y * rad), 1);
    if (z > 0) return [focal * u / z, -focal * v / z];
  }
  function offsets(u, v) {
    const [x, y, z] = inverse(u, -v, focal);
    if (z > 0) return [deg(Math.atan2(x, z)), deg(Math.atan2(y, z))];
  }
  const lens = { rotate, inverse, project, offsets, pitch, c, s, cr, sr };
  framings.set(plan, { frameX, frameY, sensorWidthMm, sensorHeightMm, focal, rollDeg, lens });
  return lens;
}

function basis(lat, lon) {
  const x = lat*rad, y = lon*rad;
  const up = [Math.cos(x)*Math.cos(y), Math.cos(x)*Math.sin(y), Math.sin(x)];
  const east = [-Math.sin(y),Math.cos(y),0];
  return {up,east,north:cross(up,east)};
}

function ecef(lat, lon, h) {
  const {up} = basis(lat,lon);
  const n = a / Math.sqrt(1 - (1-b*b/(a*a))*up[2]**2);
  return [up[0]*(n+h),up[1]*(n+h),up[2]*(n*b*b/(a*a)+h)];
}

// 촬영자의 눈높이에서 전경을 향하는 WGS84 시선을 현지 수평계로 변환한다.
function sightline(anchor, lat, lon, eye) {
  const delta = add(anchor,ecef(lat,lon,eye),-1);
  const local = basis(lat,lon);
  const east = dot(delta,local.east), north = dot(delta,local.north);
  const metres = Math.hypot(east,north);
  const bearing = (360+deg(Math.atan2(east,north)))%360;
  const altitude = deg(Math.atan2(dot(delta,local.up),metres));
  return {delta,local,metres,bearing,altitude};
}

export function foregroundAngles(plan, lat, lon, eye) {
  const anchor = ecef(plan.latitude,plan.longitude,plan.elevationM);
  const {bearing,altitude} = sightline(anchor,lat,lon,eye);
  return {bearing,altitude};
}

// Astronomy Engine "normal"의 Saemundsson 근사. 지평선 아래 외삽은 쓰지 않는다.
// 낮은 달 비교용 범위만 허용하며 1010 hPa, 10 °C 기준에서 기압·기온을 보정한다.
export function moonRefraction(altitude, { pressure, temperature }) {
  if (![altitude, pressure, temperature].every(Number.isFinite) ||
      altitude < 0 || altitude > 15 || pressure < 300 || pressure > 1100 ||
      temperature < -80 || temperature > 60) return null;
  return globalThis.Astronomy.Refraction("normal", altitude) * (pressure / 1010) * (283 / (273 + temperature));
}

// 같은 촬영지에서 천체 중심만 이동한다. 전경 시선과 원반의 각반지름은 그대로다.
export function compareMoon(position, evaluate, correction) {
  const before = evaluate(position);
  if (!Number.isFinite(correction)) return { before, after: null };
  const after = evaluate({ ...position, altitude: position.altitude + correction });
  return { before, after };
}

export function moonSite(plan, [lat, lon]) {
  const anchor = ecef(plan.latitude, plan.longitude, plan.elevationM);
  const { bearing, altitude, metres } = sightline(anchor, lat, lon, plan.cameraM);
  if (!(metres > 0.01 && metres <= plan.radiusKm * 1000 && altitude > 0)) return null;
  return { az: bearing, alt: altitude, observer: new globalThis.Astronomy.Observer(lat, lon, plan.cameraM) };
}

// 고정점에서 대표 후보까지의 WGS84 직선거리와 진북 기준 방위각
export function displacement(from, to) {
  const delta = add(ecef(...to,0),ecef(...from,0),-1);
  const {east,north} = basis(...from);
  return {
    metres: Math.hypot(...delta),
    bearing: (360+deg(Math.atan2(dot(delta,east),dot(delta,north))))%360,
  };
}

// 고정점에서 지정 방위각·WGS84 직선거리에 있는 지표점. 반경이 지나치게 크면 null.
export function chordPoint(from, bearing, metres) {
  const [lat, lon] = from ?? [];
  if (![lat, lon, bearing, metres].every(Number.isFinite) ||
      Math.abs(lat) > 90 || Math.abs(lon) > 180 || metres <= 0 || metres > 2*a) return null;
  const anchor = ecef(lat, lon, 0);
  const local = basis(lat, lon);
  const angle = bearing * rad;
  const tangent = [0,1,2].map(i => local.east[i]*Math.sin(angle) + local.north[i]*Math.cos(angle));
  const radius = metres * (1 - 1e-9);
  // 타원체 식에 기준점 + 거리 × 단위 방향을 대입한 뒤 기준점 항을 소거한다.
  // 1에 가까운 두 값을 직접 빼면 수 cm 거리에서 교점의 부호가 사라진다.
  const n = a*a / dot(anchor,local.up);
  function residual(beta) {
    const s = Math.sin(beta);
    const z = Math.cos(beta)*tangent[2] - s*local.up[2];
    return radius*(1 + (a*a/(b*b) - 1)*z*z) - 2*n*s;
  }
  if (residual(Math.PI/2) > 0) return null;
  let lo = 0, hi = Math.PI/2;
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi)/2;
    if (residual(mid) > 0) lo = mid;
    else hi = mid;
  }
  const beta = (lo + hi)/2;
  const [latitude, longitude] = latLon(add(add(anchor,tangent,radius*Math.cos(beta)),local.up,-radius*Math.sin(beta)));
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? [latitude, longitude] : null;
}

function latLon(p) {
  const radius = Math.hypot(p[0],p[1]), e2 = 1-b*b/(a*a);
  let lat = Math.atan2(p[2],radius*(1-e2));
  for (let i=0;i<3;i++) {
    const sin = Math.sin(lat);
    lat = Math.atan2(p[2]+a*e2*sin/Math.sqrt(1-e2*sin*sin),radius);
  }
  return [deg(lat),deg(Math.atan2(p[1],p[0]))];
}

// UTC 분을 현지 날짜로 묶어 자정 경계 및 서머타임 중복 시각 보존.
export function localMinutes(date, timeZone) {
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",
    hourCycle:"h23",timeZone
  });
  const midnight = Date.parse(date+"T00:00:00Z");
  const result = [];
  const seen = new Set();
  for (let i=-14*60; i<38*60; i++) {
    const time = new Date(midnight+i*60000);
    const parts = Object.fromEntries(fmt.formatToParts(time).map(p=>[p.type,p.value]));
    if (parts.year+"-"+parts.month+"-"+parts.day!==date) continue;
    const label = parts.hour+":"+parts.minute;
    result.push({time, label: label+(seen.has(label) ? " (두 번째)" : "")});
    seen.add(label);
  }
  if (!result.length) throw new Error("날짜와 시간대를 확인하세요.");
  return result;
}

// 현지 하루의 분 인덱스로 계산해 시계가 바뀌는 날도 실제 경과 시간을 쓴다.
export function shootingTime(departure, travel, setup, target, end) {
  const ready = departure + travel + setup;
  return {ready, deadline: target - travel - setup, margin: target - ready,
    remaining: end == null ? null : end - ready};
}

export function minuteIndex(rows, plan) {
  const label = plan.startTime + (plan.startOccurrence === "2" ? " (두 번째)" : "");
  const index = rows.findIndex(row => row.label === label);
  if (index < 0) throw new Error("지정한 현지 시각이 없습니다. 날짜와 시간대를 확인하세요.");
  return index;
}

export function centerLimits({toleranceDeg, toleranceXDeg = toleranceDeg, toleranceYDeg = toleranceDeg}) {
  return {x:toleranceXDeg, y:toleranceYDeg};
}

export function centerMatches(limits, dx, dy) {
  return Math.abs(dx)<=limits.x+epsilon && Math.abs(dy)<=limits.y+epsilon;
}

// 부호를 각도와 따로 읽어 −00:30도 음수로 유지한다.
function coordinate(text) {
  if (typeof text !== "string") return NaN;
  const parts = /^([+−-]?)(\d+(?:\.\d+)?)(?::(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?)?$/.exec(text.trim());
  if (!parts) return NaN;
  const [, sign, whole, minutes = 0, seconds = 0] = parts;
  if ((parts[3] && whole.includes(".")) || minutes >= 60 || seconds >= 60) return NaN;
  return (sign === "-" || sign === "−" ? -1 : 1) * (+whole + minutes/60 + seconds/3600);
}

export function targetError(plan) {
  if (planetFor(plan.target)) {
    if (plan.mode === "outline") return "행성은 중심 정렬만 지원합니다.";
    return plan.date === undefined ? "" : planetDateError(plan.target, plan.date);
  }
  if (plan.target === "moon" || plan.target === "M31") return "";
  if (plan.target !== "custom" || typeof plan.targetName !== "string" || !plan.targetName.trim())
    return "천체 이름을 입력하세요.";
  if (plan.frameEpoch !== "J2000") return "적도 좌표 J2000만 지원합니다.";
  if (!["hours", "degrees"].includes(plan.raUnit)) return "적경 단위를 시 또는 도로 선택하세요.";
  const limit = plan.raUnit === "hours" ? 24 : 360;
  const ra = coordinate(plan.ra);
  if (!(ra >= 0 && ra < limit)) return `적경은 0 이상 ${limit} 미만, 분과 초는 60 미만으로 입력하세요.`;
  if (!(Math.abs(coordinate(plan.dec)) <= 90)) return "적위는 −90°부터 +90°까지, 분과 초는 60 미만으로 입력하세요.";
  if (plan.stars !== undefined) {
    if (!Array.isArray(plan.stars) || plan.stars.length > 12) return "함께 담을 별은 최대 12개입니다.";
    const names = new Set([plan.targetName.trim()]);
    for (const [i, star] of plan.stars.entries()) {
      const prefix = `${i + 1}번 별 · `;
      if (!star || !["required", "optional"].includes(star.role)) return prefix + "필수 또는 참고를 선택하세요.";
      const { targetName, frameEpoch, raUnit, ra, dec } = star;
      const problem = targetError({ target: "custom", targetName, frameEpoch, raUnit, ra, dec });
      if (problem) return prefix + problem;
      if (targetName.length > 60 || names.has(targetName.trim())) return prefix + "서로 다른 이름을 60자 이내로 입력하세요.";
      names.add(targetName.trim());
    }
    if (plan.stars.length && [plan.majorArcmin, plan.minorArcmin, plan.paDeg].some(v => v !== undefined))
      return "여러 별을 함께 검사하려면 기준별의 장축·단축·위치각을 비워 주세요.";
  }
  const {majorArcmin, minorArcmin, paDeg} = plan;
  const axes = [majorArcmin, minorArcmin, paDeg];
  if (axes.every(value => value === undefined)) return "";
  if (!axes.every(Number.isFinite)) return "장축·단축·위치각을 모두 입력하거나 모두 비워 주세요.";
  if (!(0 < minorArcmin && minorArcmin <= majorArcmin && majorArcmin < 10800))
    return "전체 각지름은 0′ < 단축 ≤ 장축 < 10800′ 범위로 입력하세요.";
  if (paDeg < 0 || paDeg >= 360) return "위치각은 0° 이상 360° 미만으로 입력하세요.";
  return "";
}

export function targetLabel(plan) {
  const planet = planetFor(plan.target);
  if (planet) return planet.name;
  return plan.target === "custom" ? plan.targetName.trim() : plan.target === "moon" ? "달" : "M31";
}

export function equatorial(plan, time, observer, body) {
  const A = globalThis.Astronomy;
  const planet = planetFor(plan.target);
  if (planet && body == null) {
    body = A.Body[planet.body];
    if (!body) throw new Error(`${planet.name} 천문 자료 부족`);
  }
  body ??= plan.target === "moon" ? A.Body.Moon : A.Body.Star1;
  // Star1은 전역 슬롯이므로 다른 계획이 사용한 뒤에도 조회 직전에 다시 지정한다.
  if (body === A.Body.Star1) {
    const manual = plan.target === "custom";
    const ra = manual ? coordinate(plan.ra) / (plan.raUnit === "degrees" ? 15 : 1) : 42/60+44.330/3600;
    const dec = manual ? coordinate(plan.dec) : 41+16/60+7.5/3600;
    A.DefineStar(body, ra, dec, 2500000);
  }
  const eq = A.Equator(body, time, observer, true, true);
  if (planet && (![eq?.ra, eq?.dec, eq?.dist].every(Number.isFinite) || eq.dist <= 0))
    throw new Error(`${planet.name} 천문 자료 부족`);
  return eq;
}

export function inDirection(bearing, direction, dateDirection) {
  const inside = d => !d || Math.abs((bearing - d.az + 540) % 360 - 180) <= d.width + epsilon;
  return inside(direction) && inside(dateDirection);
}

export function createSearch(plan) {
  const A = globalThis.Astronomy;
  if (!A) throw new Error("천문 계산 파일을 읽을 수 없습니다.");
  const {latitude, longitude, elevationM, cameraM, radiusKm, focalLengthMm,
    sensorWidthMm,sensorHeightMm,offsetXDeg:x,offsetYDeg:y} = plan;
  const limits = centerLimits(plan);
  const {x:tx,y:ty} = limits;
  const problem = targetError(plan);
  if (problem) throw new Error(planetFor(plan.target) ? problem : `천체 직접 입력: ${problem}`);
  if (![latitude,longitude,elevationM,cameraM,radiusKm,focalLengthMm,sensorWidthMm,
    sensorHeightMm,x,y,tx,ty].every(Number.isFinite))
    throw new Error("좌표, 천체, 장비 설정을 확인하세요.");
  if (elevationM <= cameraM) throw new Error("기준점은 카메라보다 높아야 합니다. 건물은 지붕 끝의 해발 높이를 입력하세요.");
  if (Math.abs(longitude)>180 || Math.min(tx,ty)<0 || Math.max(tx,ty)>90 || Math.min(focalLengthMm,sensorWidthMm,sensorHeightMm)<=0)
    throw new Error("경도, 허용 오차, 렌즈와 센서 크기를 확인하세요.");
  if (Math.abs(latitude)>83 || radiusKm>100 || radiusKm<=0)
    throw new Error("위도 ±83° 이내, 반경 100 km 이내의 구역을 선택하세요.");
  const lens = framing(plan);
  function inside(dx,dy) {
    const p = lens.project(dx,dy);
    return p && Math.abs(p[0]) <= sensorWidthMm/2 + focalLengthMm*epsilon*rad &&
      Math.abs(p[1]) <= sensorHeightMm/2 + focalLengthMm*epsilon*rad;
  }
  if (!inside(x,y)) throw new Error("천체 중심을 화각 안에 놓으세요.");
  if (plan.mode==="outline") throw new Error("전체 윤곽은 아직 판정할 수 없습니다. 중심 정렬로 바꿔 주세요.");
  const anchor = ecef(latitude,longitude,elevationM);
  const {up,east,north} = basis(latitude,longitude);
  const at = new A.Observer(latitude,longitude,elevationM);
  const k = ((a+cameraM)/(b+cameraM))**2-1;
  const weighted = (p,q) => dot(p,q)+k*p[2]*q[2];
  const altitudeTerm = weighted(anchor,anchor)-(a+cameraM)**2;

  function sky(time, object) {
    const eq = equatorial(plan, time, at, object);
    const h = A.Horizon(time,at,eq.ra,eq.dec);
    const az = h.azimuth*rad, el = h.altitude*rad;
    const direction = up.map((v,i) => v*Math.sin(el) +
      Math.cos(el)*(east[i]*Math.sin(az)+north[i]*Math.cos(az)));
    return {direction, distance:eq.dist*A.KM_PER_AU*1000, altitude:h.altitude, azimuth:h.azimuth};
  }

  // 동일 해발의 카메라 위치를 가정하고, 전경에서 천체 반대쪽으로 광선을 역추적.
  function solve(s, dx, dy) {
    if (s.altitude < minCandidateAltitude) return null;
    const u = Math.tan(dx*rad), v = Math.tan(dy*rad);
    const norm = Math.hypot(1,u,v);
    let f = s.direction, vertical = up, toBody = s.direction, point;
    // 고도가 높고 세로 편차가 크면 화면 축이 천천히 수렴한다.
    for (let j=0;j<48;j++) {
      const right = unit(cross(f,vertical));
      const top = cross(right,f);
      const next = unit(add(add(toBody,right,-u/norm),top,-v/norm));
      const w = weighted(next,next), p = weighted(anchor,next);
      const disc = p*p - w*altitudeTerm;
      if (!(disc>=0 && p>0)) return null;
      const distance = altitudeTerm / (p+Math.sqrt(disc));
      point = add(anchor,next,-distance);
      vertical = unit([point[0],point[1],point[2]*(1+k)]);
      // 팽창 타원체와 일정 표고면 간 오차를 광선 방향으로 보정.
      const height = dot(point,vertical)-Math.sqrt(a*a+(b*b-a*a)*vertical[2]**2);
      const incidence = dot(vertical,next);
      if (!(incidence>0)) return null;
      point = add(point,next,(cameraM-height)/incidence);
      toBody = unit(add(s.direction,next,distance/s.distance));
      const drift = Math.hypot(...add(f,next,-1));
      f = next;
      if (j>0 && drift<1e-10) break;
    }
    const ll = latLon(point);
    const result = project(s,ll);
    if (!result || Math.max(Math.abs(result.x-dx),Math.abs(result.y-dy))>epsilon) return null;
    return {...result,ll};
  }

  function project(s,ll,details=false) {
    const {delta,local,metres,bearing,altitude} = sightline(anchor,ll[0],ll[1],cameraM);
    if (!(metres>0.01 && metres<=radiusKm*1000) || altitude<=0) return null;
    const f = unit(delta), right = unit(cross(f,local.up)), top = cross(right,f);
    const line = unit(add(s.direction,delta,1/s.distance));
    const z = dot(line,f);
    if (!(z>0 && dot(line,local.up)>0)) return null;
    const X = deg(Math.atan2(dot(line,right),z)), Y = deg(Math.atan2(dot(line,top),z));
    if (!details && !inDirection(bearing, plan.direction, plan.dateDirection)) return null;
    const result = {x:X,y:Y,metres,bearing,error:Math.hypot(X-x,Y-y)};
    if (details) {
      result.altitude = altitude;
      result.skyAzimuth = (360+deg(Math.atan2(dot(line,local.east),dot(line,local.north))))%360;
      result.skyAltitude = deg(Math.asin(clamp(dot(line,local.up),1)));
    }
    return result;
  }

  const clamp = (value,limit) => Math.max(-limit,Math.min(value,limit));
  function limit(s) {
    // 달 중심 겹침을 고르면 사각 허용 범위를 달 원반으로 제한.
    return plan.target==="moon" && !plan.moonCriterion && x===0 && y===0 ? deg(Math.asin(1737400/s.distance)) : Infinity;
  }
  function offset(s,i,n) {
    const a = 2*Math.PI*i/n, cx = Math.cos(a), cy = Math.sin(a);
    const dx = tx*cx, dy = ty*cy;
    const r = Math.min(limit(s)/Math.hypot(dx,dy),1/Math.max(Math.abs(cx),Math.abs(cy)));
    return clipped(r*dx,r*dy);
  }
  function clipped(dx,dy) {
    if (inside(x+dx,y+dy)) return [x+dx,y+dy];
    let lo=0, hi=1;
    for (let j=0;j<24;j++) {
      const mid=(lo+hi)/2;
      if (inside(x+mid*dx,y+mid*dy)) lo=mid;
      else hi=mid;
    }
    return [x+lo*dx,y+lo*dy];
  }
  function candidate(s) {
    const center = solve(s,x,y);
    if (center || (!tx && !ty) || s.altitude < minCandidateAltitude) return center;
    let closest = null;
    for (let i=0;i<8;i++) {
      const pt = solve(s,...offset(s,i,8));
      if (pt && (!closest || pt.error<closest.error)) closest=pt;
    }
    return closest;
  }
  function region(s,seed) {
    if (!seed || (!tx && !ty)) return [];
    const ring = [];
    for (let i=0;i<64;i++) {
      // 폭이 없는 구간은 한쪽 끝에서 다른 끝까지 한 번만 따라간다.
      const t = 2*i/63-1;
      const [sx,sy] = tx && ty ? offset(s,i,64) :
        clipped(t*Math.min(tx,limit(s)),t*Math.min(ty,limit(s)));
      let point = solve(s,sx,sy);
      if (!point) {
        let lo=0,hi=1;
        point=seed;
        for (let j=0;j<12;j++) {
          const t=(lo+hi)/2;
          const edge=solve(s,seed.x+t*(sx-seed.x),seed.y+t*(sy-seed.y));
          if (edge) {point=edge;lo=t;} else hi=t;
        }
      }
      ring.push(point.ll);
    }
    return ring;
  }
  function accepted(s,p) {
    if (!p || !inside(p.x,p.y)) return null;
    return centerMatches(limits,p.x-x,p.y-y) && p.error<=limit(s)+epsilon ? p : null;
  }
  const matches = (s,ll) => accepted(s,project(s,ll));
  function inspect(s,ll) {
    const p=project(s,ll,true);
    return p && {...p,matched:inDirection(p.bearing,plan.direction,plan.dateDirection) && Boolean(accepted(s,p))};
  }
  const sunAltitude = time => sky(time,A.Body.Sun).altitude;
  return {sky, solve, candidate, region, matches, inspect, sunAltitude};
}
