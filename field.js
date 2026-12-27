import { displacement } from "./alignment.mjs";
import { terrain } from "./alignment.js";
import { terrainSourceText } from "./terrain-sources.js";
import { zoneLabel } from "./dates.js";
import { fieldProbes, MAX_RING_RADIUS_M, summarizeField } from "./field.mjs";

const el = id => document.getElementById(id);
const coordText = ll => ll.map(n => n.toFixed(6)).join(", ");
const valid = ([lat,lon]) => Number.isFinite(lat) && Math.abs(lat)<=90 &&
  Number.isFinite(lon) && Math.abs(lon)<=180;
const ACQUISITION_MS = 60000;
const FUTURE_MS = 5000;

export { existingHeight, offset, valid };

function offset(from,to,compass) {
  const {metres,bearing} = displacement(from,to);
  return metres < .05 ? "0 m" : `${compass(bearing)} ${metres.toFixed(1)} m`;
}

// 온라인 표고는 이미 읽은 셀만 사용한다. alongRay·load를 넘기지 않고 zoom·cellAt은 유지.
function existingHeight(height) {
  const read = typeof height.existing === "function"
    ? (lat, lon) => height.existing(lat, lon)
    : (lat, lon) => height(lat, lon);
  if (height.zoom !== undefined) read.zoom = height.zoom;
  if (height.existingCellAt) read.cellAt = height.existingCellAt;
  else if (height.cellAt) read.cellAt = height.cellAt;
  if (height.sourceAt) read.sourceAt = height.sourceAt;
  if (height.existingSource) read.cellSource = height.existingSource;
  else if (height.cellSource) read.cellSource = height.cellSource;
  if (height.sourceLabel) read.sourceLabel = height.sourceLabel;
  if (height.selection) Object.defineProperty(read, "selection", { get: () => height.selection });
  if (height.source) Object.defineProperty(read, "source", { get: () => height.source });
  if (height.delft) read.delft = height.delft;
  if (height.cameraM !== undefined) read.cameraM = height.cameraM;
  return read;
}

function surveyScope(context, height) {
  if (!height) return "기하 추정 · 가림 미검사";
  const tripod = context.survey?.tripod ?? 1.6;
  if (height.delft) {
    const mode = context.roof?.mode ?? "ground";
    const basis = mode === "flat" ? `평지 가정 · 지면 0.05 m + 지상 ${tripod} m`
      : mode === "direct" ? `직접 입력 NAP ${context.plan.cameraM} m`
      : `AHN + 지상 ${tripod} m`;
    return `델프트 구도·가림 검사 · ${basis} · 건물 135 m`;
  }
  if (height.sourceAt) return `구도·지형·건물 검사 · 후지산 Z15 · 지면 + ${tripod} m`;
  return `구도·지형 검사 · 건물 미확인 · ${terrainSourceText(height) || "온라인 Z11"} · 지면 + ${tripod} m`;
}

function stampText(timestamp, timeZone) {
  const date = new Date(timestamp);
  const iso = date.toISOString();
  try {
    const local = new Intl.DateTimeFormat("sv-SE", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).format(date);
    return `${iso} · ${local} ${zoneLabel(timeZone, date)}`;
  } catch {
    return `${iso} UTC`;
  }
}

export function fieldCheck(L,map,context,pause) {
  const panel = el("fieldCheck"), entry = el("fieldCoords"), status = el("fieldStatus");
  const locate = el("locateOnce"), markButton = el("markField");
  const layer = L.layerGroup().addTo(map);
  let point, marking = false, request = 0, revision = 0, expiryTimer, packed;
  // 닫자마자 다시 열면 toggle이 하나로 합쳐진다. open이 제거된 기록은 따로 처리한다.
  function disclosureChanged(records) {
    if (records.some(record => record.oldValue !== null)) {
      clear();
      entry.reset();
    }
    if (panel.open) pause();
  }
  const disclosure = new MutationObserver(disclosureChanged);
  disclosure.observe(panel, {attributeFilter:["open"], attributeOldValue:true});
  window.addEventListener("pagehide",reset);
  function abortPacked() {
    packed?.controller.abort();
    packed = null;
  }
  function clear() {
    point = null;
    request++;
    revision++;
    clearTimeout(expiryTimer);
    expiryTimer = undefined;
    abortPacked();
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
  async function heightFor(ctx,ll,current) {
    const survey = ctx.survey;
    if (!survey) return {height:null};
    if (survey.height) { abortPacked(); return {height:survey.height}; }
    const dem = survey.dem;
    if (!dem) { abortPacked(); return {height:null}; }
    if (!dem.sourceAt) { abortPacked(); return {height:existingHeight(dem)}; }
    if (!ctx.pack) { abortPacked(); return {height:null}; }
    if (!packed || packed.survey !== survey || packed.pack !== ctx.pack ||
        packed.lat !== ll[0] || packed.lon !== ll[1]) {
      abortPacked();
      const controller = new AbortController();
      const entry = {survey, pack:ctx.pack, lat:ll[0], lon:ll[1], controller};
      entry.promise = terrain(ll[0], ll[1], {pack:ctx.pack, signal:controller.signal});
      entry.promise.catch(() => {});
      packed = entry;
    }
    try {
      const height = await packed.promise;
      return current() ? {height} : {stale:true};
    } catch (error) {
      if (!current()) return {stale:true};
      if (error?.name === "AbortError") return {stale:true};
      return {height:null, note:"자료 부족 · 패키지 지형을 읽지 못했습니다"};
    }
  }
  function formatStatus(ctx, ll, heading, probes, summary, height, note, stale) {
    const lines = [heading, `${ctx.plan.date} ${ctx.row.label} · ${surveyScope(ctx, height)}`];
    const geometry = summary.center.geometry;
    const geoState = geometry?.matched === true ? "일치" : geometry?.matched === false ? "구도 밖" : "계산 실패";
    if (height) {
      const terrain = summary.center.terrain;
      const terrainText = terrain ? terrain.state : "미검사";
      lines.push(`중심 ${geoState}(기하) · 중심 ${terrainText}(지형·가림)`);
    } else {
      lines.push(`중심 ${geoState}`);
    }
    if (note) lines.push(note);
    const accuracy = point.accuracy;
    if (Number.isFinite(accuracy)) {
      const radius = `정확도 반경 ${accuracy > 0 && accuracy < 0.1 ? accuracy : accuracy.toFixed(1)} m`;
      if (accuracy === 0) {
        lines.push(`${radius} · 불확실성 표본 없음(중심만 검사)`);
      } else if (probes.ringSkipped) {
        lines.push(`${radius} · 원주 8방향 미검사 · 주변 ${summary.total}곳 표본 판정`);
      } else {
        lines.push(`${radius} · 주변 ${summary.total}곳 표본 판정`);
      }
      if (accuracy > 0) {
        const g = summary.geometry;
        lines.push(`주변 기하 판정 · 일치 ${g.matched}곳 · 구도 밖 ${g.outside}곳` +
          (g.failed ? ` · 계산 실패 ${g.failed}곳` : ""));
        if (height) {
          const parts = summary.terrainLabels.map(label => `${label} ${summary.terrainClasses[label]}곳`);
          lines.push(`지형·가림 판정 · ${parts.length ? parts.join(" · ") : "판정 없음"}`);
        } else {
          lines.push("가림·지형 미검사 · 표본별 가시성 확인 안 함");
        }
        lines.push("표본 사이 미검사 · 정확도 원 전체의 일치 여부는 미확인입니다. 가시성도 보장하지 않습니다.");
      }
    } else {
      lines.push("정확도 미확인 · 불확실성 표본 없음(중심만 검사)");
    }
    if (stale) lines.push("측위 후 1분 초과 · 다시 측위하세요 (자동 재측위 없음)");
    return lines.join("\n");
  }
  async function update() {
    const ctx = context();
    panel.hidden = !ctx.pin;
    if (!ctx.pin || !point || !panel.open) return;
    if (!ctx.survey) abortPacked();
    const id = ++revision;
    const current = () => id === revision;
    const {ll,accuracy,source} = point;
    const {plan,pin,row,survey} = ctx;
    const heading = `${source} · ${coordText(ll)} · 현장에서 핀까지 직선 ${offset(ll,pin,ctx.compass)}`;
    const probes = fieldProbes(ll, accuracy, survey?.sites ?? []);
    status.textContent = heading + "\n검사 중";
    try {
      const got = await heightFor(ctx,ll,current);
      if (!current() || got.stale) return;
      let height = got.height;
      const note = got.note;
      let summary;
      for (let pass = 0; pass < 8; pass++) {
        if (!current()) return;
        summary = summarizeField(ctx, {
          ll, time:row.time, height, tripod:survey?.tripod ?? 1.6, probes:probes.probes,
        });
        if (!height?.sourceAt || !height.load) break;
        const loading = height.load();
        if (!loading) break;
        try {
          await loading;
        } catch (error) {
          if (!current() || error?.name === "AbortError") return;
          height = null;
          break;
        }
        if (!current()) return;
      }
      if (!current()) return;
      const stale = Number.isFinite(point?.acquiredAt) && Date.now() - point.acquiredAt > ACQUISITION_MS;
      status.textContent = formatStatus(ctx, ll, heading, probes, summary, height, note, stale);
    } catch {
      if (current()) status.textContent = heading + "\n자료 부족 · 현장 좌표를 다시 확인하세요.";
    }
  }
  function scheduleExpiry(acquiredAt) {
    clearTimeout(expiryTimer);
    if (!Number.isFinite(acquiredAt)) return;
    const wait = Math.max(0, acquiredAt + ACQUISITION_MS - Date.now()) + 25;
    expiryTimer = setTimeout(() => {
      expiryTimer = undefined;
      if (!point || point.acquiredAt !== acquiredAt || !panel.open) return;
      update();
    }, wait);
  }
  function setPoint(ll,source,accuracy,acquiredAt) {
    clear();
    if (!valid(ll)) {
      status.textContent = "위도와 경도를 확인하세요.";
      return;
    }
    point = {ll,source,accuracy,acquiredAt};
    const pos = context().display(ll);
    if (accuracy > 0 && accuracy <= MAX_RING_RADIUS_M) L.circle(pos,{radius:accuracy,color:"#ae4419",dashArray:"5 4",
      weight:2,fillOpacity:.08,interactive:false}).addTo(layer);
    L.circleMarker(pos,{className:"field-position",color:"#9b320a",radius:8,
      weight:3,fillColor:"#fff",fillOpacity:.6,interactive:false}).addTo(layer)
      .bindTooltip("현장",{permanent:true,direction:"top",offset:[0,-8]});
    scheduleExpiry(acquiredAt);
    update();
  }
  locate.onclick = () => {
    pause();
    // 새 요청은 이전에 쌓인 열기·닫기 기록의 영향을 받지 않는다.
    disclosure.takeRecords();
    clear();
    entry.reset();
    const id = request;
    const active = () => {
      const changes = disclosure.takeRecords();
      if (changes.length) disclosureChanged(changes);
      return id === request && panel.open;
    };
    const timeZone = context().plan.timeZone;
    function fail(reason) {
      if (!active()) return;
      clear();
      status.textContent = reason + " · 지도에서 지정하거나 좌표를 입력하세요.";
    }
    locate.disabled = true;
    status.textContent = "기기 위치 확인 중";
    try {
      navigator.geolocation.getCurrentPosition(({coords,timestamp} = {}) => {
        if (!active()) return;
        if (!coords) return fail("위치 확인 실패");
        const age = Date.now()-timestamp;
        if (!Number.isFinite(timestamp) || age > ACQUISITION_MS || age < -FUTURE_MS)
          return fail("측위 시각 오류 또는 1분 초과 · 다시 측위하세요");
        if (!Number.isFinite(coords.accuracy) || coords.accuracy < 0) return fail("위치 정확도 미확인");
        setPoint([coords.latitude,coords.longitude],`기기 측위 ${stampText(timestamp,timeZone)}`,coords.accuracy,timestamp);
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
  el("endField").onclick = () => { reset(); panel.querySelector("summary").focus(); };
  reset();
  function dispose() {
    disclosure.disconnect();
    window.removeEventListener("pagehide",reset);
    reset();
  }
  return {update,reset,dispose,mark(ll) {
    if (!marking || !panel.open) return false;
    setPoint(ll,"지도 지정");
    panel.scrollIntoView({block:"nearest"});
    return true;
  }};
}
