import { displacement } from "./alignment.mjs";

const reasons = { closed:"출입 통제", water:"수면", building:"건물 내부" };
const stamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/;
function instant(value) {
  if (typeof value !== "string" || !stamp.test(value)) return NaN;
  const local = value.slice(0,16);
  const date = new Date(local+"Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0,16) !== local) return NaN;
  return Date.parse(value);
}

const named = value => typeof value === "string" && value.trim();
const coordinate = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

export function parseEvidence(data) {
  if (!Array.isArray(data)) throw new Error("근거 목록이 필요합니다.");
  return data.map(({kind, source, zone, from, until, points, nightOpen}) => {
    const path = kind === "walkway";
    const start = instant(from), end = instant(until);
    if (typeof kind !== "string" || (!path && !Object.hasOwn(reasons,kind)) || !named(source) || !named(zone) ||
        !(start < end) ||
        !Array.isArray(points) || points.length < (path ? 2 : 3) || !points.every(coordinate)) {
      throw new Error("근거의 종류, 출처, 구역, 시각과 위경도를 확인하세요.");
    }
    return { kind, points, start, end, open:nightOpen === true,
      info:`출처: ${source} · ${zone} · ${from} ~ ${until}` };
  });
}

export function evidenceInput(update) {
  const file = document.getElementById("accessFile");
  const status = document.getElementById("accessStatus");
  file.value = "";
  status.textContent = "";
  let applied = 0;
  file.onchange = async () => {
    const selected = file.files[0];
    let records = [];
    try {
      if (selected) records = parseEvidence(JSON.parse(await selected.text()));
      if (file.files[0] !== selected) return;
      status.textContent = selected ? `근거 ${records.length}건 · 지형과 별도 판정` : "";
    } catch {
      if (file.files[0] !== selected) return;
      file.value = "";
      if (applied) {
        status.textContent = "근거 파일 형식 오류 · 이전 근거 " + applied + "건 유지";
        return;
      }
      status.textContent = "근거 파일 형식 오류 · 접근 미확인";
    }
    applied = records.length;
    update(records);
  };
  document.getElementById("clearAccess").onclick = () => {
    file.value = "";
    file.onchange();
  };
}

// 파일과 현장 근거는 현재 문서에서만 공유하고 계획·방문 기록에 넣지 않는다.
export function planEvidence(form) {
  const controls = document.getElementById("accessControls");
  let records = [], redraw;
  evidenceInput(next => {
    records = next;
    form.dispatchEvent(new Event("planchange"));
    redraw?.(records);
  });
  return {
    get records() { return records; },
    showMap(update) {
      document.getElementById("forecastAccess").append(controls);
      redraw = update;
    },
    showEditor() {
      redraw = null;
      document.getElementById("planAccess").append(controls);
    },
  };
}

const active = (r,time) => r.start <= time && time < r.end;
const delta = ([x,y],[u,v]) => [u-x,v-y];
const cross = ([x,y],[u,v]) => x*v-y*u;
const between = (a,b,t) => a.map((x,i) => x+(b[i]-x)*t);
// 좌표 연산의 반올림만 허용한다. 지도 픽셀이나 주변 탐색 반경을 쓰지 않는다.
function onLine(a,b,p) {
  const d = delta(a,b);
  return Math.abs(cross(d,delta(a,p))) <= 1e-10*Math.hypot(...d) &&
    p.every((x,i) => x >= Math.min(a[i],b[i])-1e-10 && x <= Math.max(a[i],b[i])+1e-10);
}

export function inside(ring,p) {
  let hit = false;
  let a = ring.at(-1);
  for (const b of ring) {
    if (onLine(a,b,p)) return true;
    if ((a[0]>p[0]) !== (b[0]>p[0]) &&
        p[1] < a[1]+(p[0]-a[0])*(b[1]-a[1])/(b[0]-a[0])) hit = !hit;
    a = b;
  }
  return hit;
}

function verdict(path, restriction) {
  if (!path && !restriction) return { text:"접근 미확인" };
  const label = restriction ? `추천 제외 · ${reasons[restriction.kind]}` :
    path.open ? "야간 개방 확인" : "야간 개방 미확인";
  const info = [path?.info,restriction?.info].filter(Boolean).join(" · ");
  return { excluded:!!restriction, open:!restriction && path.open, label, info, text:`${label} · ${info}` };
}

export function accessAt(records,p,time) {
  let path, restriction;
  for (const record of records) {
    if (!active(record,time)) continue;
    const {points,kind} = record;
    if (kind === "walkway") {
      if (points.some((b,i) => i && onLine(points[i-1],b,p)) && !path?.open) path = record;
    } else if (!restriction && inside(points,p)) restriction = record;
  }
  return verdict(path,restriction);
}

// 후보와 제한 다각형의 모든 경계에서 먼저 자른다. 오목한 곳과 변 위의 구간도 포함한다.
function cuts(a,b,rings) {
  const d = delta(a,b);
  const axis = Math.abs(d[0]) > Math.abs(d[1]) ? 0 : 1;
  const values = [0,1];
  for (const ring of rings) {
    let c = ring.at(-1);
    for (const e of ring) {
      const edge = delta(c,e), offset = delta(a,c);
      const divisor = cross(d,edge);
      if (divisor) {
        const u = cross(offset,d)/divisor;
        if (u >= 0 && u <= 1) values.push(cross(offset,edge)/divisor);
      } else if (onLine(a,b,c)) values.push(offset[axis]/d[axis]);
      c = e;
    }
  }
  return values.filter(t => t >= 0 && t <= 1).sort((x,y) => x-y);
}

export function walkwaySections(records,ring,time) {
  if (ring.length < 3) return [];
  const current = records.filter(r => active(r,time));
  const limits = current.filter(r => r.kind !== "walkway");
  const rings = [ring,...limits.map(r => r.points)];
  const sections = [];
  for (const path of current) {
    if (path.kind !== "walkway") continue;
    for (let i=1; i<path.points.length; i++) {
      const a = path.points[i-1], b = path.points[i];
      if (a[0] === b[0] && a[1] === b[1]) continue;
      const values = cuts(a,b,rings);
      for (let j=1; j<values.length; j++) {
        const lo = values[j-1], hi = values[j];
        if (hi-lo < 1e-10) continue;
        const mid = between(a,b,(lo+hi)/2);
        if (!inside(ring,mid)) continue;
        const points = [between(a,b,lo),between(a,b,hi)];
        const restriction = limits.find(r => inside(r.points,mid));
        sections.push({ ...verdict(path,restriction), points, mid, metres:displacement(...points).metres });
      }
    }
  }
  return sections;
}
