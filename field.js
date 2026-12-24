import { createSearch, displacement } from "./alignment.mjs";
import { alignment, viewpoint } from "./alignment.js";

const el = id => document.getElementById(id);
export const coordText = ll => ll.map(n => n.toFixed(6)).join(", ");
export const valid = ([lat,lon]) => Number.isFinite(lat) && Math.abs(lat)<=90 &&
  Number.isFinite(lon) && Math.abs(lon)<=180;

export function offset(from,to,compass) {
  const {metres,bearing} = displacement(from,to);
  return metres < .05 ? "0 m" : `${compass(bearing)} ${metres.toFixed(1)} m`;
}

// 온라인 표고는 이미 읽은 셀만 사용. 현장 좌표로 타일 요청을 예약하지 않는다.
export function fieldHeight(survey) {
  const height = survey?.height ?? survey?.dem;
  if (!height || height.sourceAt || height.delft) return height;
  return Object.assign((lat,lon) => height(lat,lon),height);
}

export function evaluate(context,ll,time,height,tripod,cameraM) {
  const {terrainPlan,sampleVerdict} = context;
  if (!height) {
    const model = cameraM == null ? context.model :
      createSearch({...context.plan,cameraM,mode:"center",dateDirection:terrainPlan.dateDirection});
    const result = model.inspect(model.sky(time),ll);
    return {state:result?.matched ? "일치" : "구도 밖", result, eye:cameraM ?? context.plan.cameraM};
  }
  if (cameraM != null) height = Object.assign(height.bind(null),height,{cameraM});
  const site = viewpoint(terrainPlan,...ll,height,tripod);
  const result = alignment(terrainPlan,site,time);
  const [,style,state] = sampleVerdict(site,result);
  return {state:style === "passed" ? "통과" : state, result, eye:site.eye};
}

export function scope(height) {
  if (!height) return "기하 추정 · 가림 미검사";
  if (height.sourceAt) return "구도·지형·건물 검사";
  return height.delft ? "델프트 구도·가림 검사" : "구도·지형 검사 · 건물 미확인";
}

// 정확도 원 안의 기존 표본과 원주 여덟 방향을 함께 검사
function nearby({ll,accuracy},sites) {
  if (!(accuracy > 0)) return [];
  const points = sites.map(s => [s.lat,s.lon]).filter(p => displacement(ll,p).metres <= accuracy);
  const lat = ll[0]*Math.PI/180, angle = accuracy/6371000;
  for (let i=0; i<8; i++) {
    const az = i*Math.PI/4;
    const phi = Math.asin(Math.sin(lat)*Math.cos(angle)+Math.cos(lat)*Math.sin(angle)*Math.cos(az));
    const delta = Math.atan2(Math.sin(az)*Math.sin(angle)*Math.cos(lat),Math.cos(angle)-Math.sin(lat)*Math.sin(phi));
    points.push([phi*180/Math.PI,(ll[1]+delta*180/Math.PI+540)%360-180]);
  }
  return points;
}

export function fieldCheck(L,map,context,pause) {
  const panel = el("fieldCheck"), entry = el("fieldCoords"), status = el("fieldStatus");
  const locate = el("locateOnce"), markButton = el("markField");
  const layer = L.layerGroup().addTo(map);
  let point, marking = false, request = 0, revision = 0;
  function clear() {
    point = null;
    request++;
    revision++;
    marking = false;
    markButton.setAttribute("aria-pressed","false");
    map.getContainer().classList.remove("mark-field");
    locate.disabled = false;
    status.textContent = "";
    layer.clearLayers();
  }
  function reset() {
    clear();
    panel.open = false;
    entry.reset();
  }
  async function update() {
    const ctx = context();
    panel.hidden = !ctx.pin;
    if (!ctx.pin || !point || !panel.open) return;
    const id = ++revision;
    const {ll,accuracy,source} = point;
    const {plan,pin,row,survey,compass} = ctx;
    const height = fieldHeight(survey);
    const points = nearby(point,survey?.sites ?? []);
    const heading = `${source} · ${coordText(ll)} · 현장에서 핀까지 직선 ${offset(ll,pin,compass)}`;
    status.textContent = heading + "\n검사 중";
    try {
      let center, states;
      do {
        center = evaluate(ctx,ll,row.time,height,survey?.tripod);
        states = new Set(points.map(p => evaluate(ctx,p,row.time,height,survey?.tripod).state));
        if (!height?.sourceAt || !await height.load()) break;
        if (id !== revision) return;
      } while (true);
      if (id !== revision) return;
      const info = [heading, `${plan.date} ${row.label} · ${scope(height)} · 중심 ${center.state}`];
      if (accuracy > 0) {
        info.push(`정확도 반경 ${accuracy.toFixed(1)} m · 주변 ${points.length}곳 표본 판정 · ${[...states].join(" / ")}`);
        info.push("표본 사이 미검사 · 정확도 원 전체의 일치 여부는 미확인입니다.");
      }
      status.textContent = info.join("\n");
    } catch {
      if (id === revision) status.textContent = heading + "\n자료 부족 · 현장 좌표를 다시 확인하세요.";
    }
  }
  function setPoint(ll,source,accuracy) {
    clear();
    if (!valid(ll)) {
      status.textContent = "위도와 경도를 확인하세요.";
      return;
    }
    point = {ll,source,accuracy};
    const pos = context().display(ll);
    if (accuracy > 0) L.circle(pos,{radius:accuracy,color:"#ae4419",dashArray:"5 4",
      weight:2,fillOpacity:.08,interactive:false}).addTo(layer);
    L.circleMarker(pos,{className:"field-position",color:"#9b320a",radius:8,
      weight:3,fillColor:"#fff",fillOpacity:.6,interactive:false}).addTo(layer)
      .bindTooltip("현장",{permanent:true,direction:"top",offset:[0,-8]});
    update();
  }
  locate.onclick = () => {
    pause();
    clear();
    entry.reset();
    const id = request;
    const active = () => id === request && panel.open;
    function fail(reason) {
      if (!active()) return;
      clear();
      status.textContent = reason + " · 지도에서 지정하거나 좌표를 입력하세요.";
    }
    locate.disabled = true;
    status.textContent = "기기 위치 확인 중";
    try {
      navigator.geolocation.getCurrentPosition(({coords,timestamp}) => {
        if (!active()) return;
        const age = Date.now()-timestamp;
        if (!Number.isFinite(timestamp) || age > 60000 || age < -5000) return fail("측위 시각 오류 또는 1분 초과 · 다시 측위하세요");
        if (!Number.isFinite(coords.accuracy) || coords.accuracy < 0) return fail("위치 정확도 미확인");
        const {timeZone} = context().plan;
        const stamp = new Intl.DateTimeFormat("sv-SE",{timeZone,dateStyle:"short",timeStyle:"medium"}).format(timestamp);
        setPoint([coords.latitude,coords.longitude],`기기 측위 ${stamp} ${timeZone}`,coords.accuracy);
      },error => fail(({1:"위치 권한 거부",3:"측위 시간 초과"})[error.code] ?? "위치 확인 실패"),
      {maximumAge:0,timeout:12000,enableHighAccuracy:true});
    } catch { fail("기기 위치 사용 불가"); }
  };
  markButton.onclick = () => {
    pause();
    const next = !marking;
    clear();
    entry.reset();
    if (!next) return;
    marking = true;
    markButton.setAttribute("aria-pressed","true");
    map.getContainer().classList.add("mark-field");
    status.textContent = "지도에서 현장 위치를 한 번 누르세요.";
    map.getContainer().scrollIntoView({block:"center"});
  };
  entry.onsubmit = event => {
    event.preventDefault();
    pause();
    setPoint([entry.elements.lat.valueAsNumber,entry.elements.lon.valueAsNumber],"직접 입력");
  };
  panel.ontoggle = () => { if (!panel.open) reset(); else pause(); };
  el("endField").onclick = () => { reset(); panel.querySelector("summary").focus(); };
  reset();
  return {update,reset,mark(ll) {
    if (!marking || !panel.open) return false;
    setPoint(ll,"지도 지정");
    panel.scrollIntoView({block:"nearest"});
    return true;
  }};
}
