import { loadGround, groundAt } from "./fuji-ground.js";
import { addTerrain } from "./topography.js";
import { centerLimits, createSearch, displacement, foregroundAngles, inDirection, localMinutes, minCandidateAltitude, minuteIndex, shootingTime, targetLabel } from "./alignment.mjs";
import { planetDateError, planetDirection, planetFor } from "./planets.mjs";
import { pointLabel } from "./points.js";
import { shootingRecords } from "./shooting-records.js";
import { inFuji } from "./fuji-search.js";
import { accessAt, walkwaySections } from "./access.js";
import { skyPanel } from "./m31-sky.js";
import { dateProgress, dateSearch, zoneLabel } from "./dates.js";
import { alignment, buildingText, coverage, sampleAt, samplePosition, surveyGrid, surveyNeighbors, skyPosition, terrain, viewpoint } from "./alignment.js";
import { terrainSourceText } from "./terrain-sources.js";
import { delftHeight, inDelft, latLon, loadDelftGrid, roofSettings } from "./roof.js";
import { fujiVerdict, inspectFujiSky } from "./fuji-data.js";
import { refractionPanel } from "./refraction.js";
import { weatherPanel } from "./weather.js";
import { fieldCheck } from "./field.js";
import { shotFinder } from "./shot-finder.js";
import { surveyRelief } from "./summit.js";
import { exampleCenter } from "./shot-search.js";

import { jumpTo, revealMap } from "./workspace.js";

const el = id => document.getElementById(id);
const coords = ll => ll.map(x => x.toFixed(6)).join(", ");
const cameraHeight = plan => +plan.cameraM.toPrecision(12) + " m";
const compass = bearing => ["북쪽","북동쪽","동쪽","남동쪽","남쪽","남서쪽","서쪽","북서쪽"][Math.round(bearing/45)%8];
const world = lon => lon >= -180 && lon < 180 ? lon : ((lon % 360 + 540) % 360) - 180;
let savedCamera, disposeField;
const styles = [
  {color:"#006862", line:"실선"},
  {color:"#984206", line:"긴 파선", dashArray:"12 6"},
  {color:"#284ba1", line:"점선", dashArray:"2 5"},
  {color:"#942960", line:"일점쇄선", dashArray:"12 5 2 5"},
];

function intervals(rows, score) {
  const ranges = [];
  rows.forEach((row, i) => {
    const value = score(row);
    if (value == null) return;
    const last = ranges.at(-1);
    if (!last || last.end !== i - 1) {
      ranges.push({start:i, end:i, best:i, value});
    } else {
      last.end = i;
      if (value < last.value) Object.assign(last, {best:i, value});
    }
  });
  return ranges;
}

// 배경 타일 없이도 위치와 축척을 읽을 수 있는 좌표 격자
function drawGrid(L, map, grid) {
  grid.clearLayers();
  const bounds = map.getBounds();
  const {x,y} = map.getSize();
  const scale = Math.max(1,parseFloat(getComputedStyle(document.documentElement).fontSize)/16);
  const half = Math.ceil(42*scale);
  function ticks(min, max, pixels, draw) {
    const span = (max-min)*125*scale/pixels;
    if (!Number.isFinite(span) || span<=0) return;
    const unit = 10**Math.floor(Math.log10(span));
    const step = [1,2,5,10].find(v => v*unit>=span)*unit;
    for (let t=Math.ceil(min/step)*step; t<max; t+=step) draw(t);
  }
  const style = {color:"#8ba8ac", opacity:0.45, weight:1, interactive:false};
  function line(start,end,point,angle) {
    L.polyline([start,end],style).addTo(grid);
    const pos = map.latLngToContainerPoint(point);
    if (pos.x<half || pos.x+half>x || pos.y+36*scale>y || (pos.x<105+half && pos.y<105)) return;
    L.marker(point,{interactive:false,keyboard:false,icon:L.divIcon({
      className:"degree",iconSize:[half*2,18*scale],html:angle.toFixed(4)+"°"
    })}).addTo(grid);
  }
  const n = bounds.getNorth(), s = bounds.getSouth(), w = bounds.getWest(), e = bounds.getEast();
  ticks(w,e,x,lon => line([s,lon],[n,lon],[map.containerPointToLatLng([0,16*scale]).lat,lon],world(lon)));
  ticks(s,n,y,lat => line([lat,w],[lat,e],[lat,map.containerPointToLatLng([half+1,0]).lng],lat));
}

export function showForecast(settings, useFujiData, sharedEvidence, viewState, originalPlan, demo = false, studioCenter) {
  const L = globalThis.L;
  if (!L) throw new Error("지도 파일을 읽을 수 없습니다.");
  disposeField?.();
  disposeField = null;
  const fieldShot = viewState?.fieldShot === true;
  const selected = settings.options ? settings.options.points.filter(p => p.active) : [{ number: 1 }];
  if (!selected.length) throw new Error("계산할 전경을 체크하세요.");
  const minutes = localMinutes(settings.date,settings.timeZone);
  const start = minuteIndex(minutes,settings);
  function forecastDay(model, plan, minutes) {
    const rows = minutes.map(minute => {
      const sky = model.sky(minute.time);
      return { ...minute, sky, c: model.candidate(sky) };
    });
    return { plan, rows };
  }
  const results = selected.map(point => {
    const plan = { ...settings, ...point };
    const pin = settings.roofPin;
    if (pin && plan.foreground === "building" && ["id","latitude","longitude","elevationM"]
      .every(key => pin[key] === plan[key])) plan.cameraM = pin.cameraM;
    const label = pointLabel(point);
    try {
      const delft = inDelft(plan);
      const model = createSearch(delft || fieldShot ? { ...plan, mode: "center" } : plan);
      return { plan, label, model, days:[forecastDay(model, plan, minutes)], delft,
        visible:true, style:styles[point.number-1] };
    } catch (error) {
      return { label, error: error.message };
    }
  });
  const valid = results.filter(r => r.model);
  const first = valid[0];
  if (!first) throw new Error(results.map(r => `${r.label}: ${r.error}`).join(" "));
  let days, direction, searchId = 0;
  let searchedDates = [settings.date];
  const progress = el("dateProgress");
  const cancelDates = el("cancelDates");
  function stopDates() {
    searchId++;
    cancelDates.hidden = true;
    progress.textContent = "";
  }
  cancelDates.onclick = () => {
    const status = progress.textContent;
    stopDates();
    progress.textContent = `취소 · ${status}`;
  };
  let { plan, model, delft } = first;
  let rows = first.days[0].rows;
  let detail = first;
  const compare = valid.length > 1;
  let anchor = [plan.latitude,plan.longitude];
  const display = ([lat,lon]) => [lat,plan.longitude+world(lon-plan.longitude)];
  let name;
  const body = targetLabel(plan);
  const planetNow = el("planetNow");
  planetNow.hidden = !planetFor(plan.target);
  const mode = plan.offsetXDeg===0 && plan.offsetYDeg===0 ? "중심 겹침" :
    `좌우 ${plan.offsetXDeg}° · 상하 ${plan.offsetYDeg}°`;
  const clock = el("clock");
  clock.max = rows.length-1;
  let timer, pin, ring, tiles, map, ranges;
  let survey, fixed, field;
  const markers = [];
  const tolerance = plan.contactToleranceDeg;
  let terrainPlan;
  const terrainRule = {
    moonCriterion: ["disk","lower","contour"].includes(plan.moonCriterion) ? plan.moonCriterion : "center",
    contactToleranceDeg: Number.isFinite(tolerance) && tolerance >= 0 && tolerance <= 0.2 ? tolerance : 0.02,
  };
  const criterion = {
    center: "달 중심 허용 범위",
    disk: "달 원반 안에 전경점 포함",
    lower: `달 아래 가장자리 접촉 ±${terrainRule.contactToleranceDeg}°`,
    contour: "윤곽 접촉은 정렬 지도에서 확인",
  };
  const roof = roofSettings();
  const basis = roof.mode === "flat" ? "평지 가정" : roof.mode === "direct" ?
    `직접 입력 NAP ${plan.cameraM} m` : `AHN + ${roof.tripod} m`;
  const form = el("survey");
  let fujiData, finder;
  const surveyProgress = el("surveyProgress");
  const cancelSurvey = el("cancelSurvey");
  const [startLat, startLon] = latLon([-104, -73]);
  const info = el("sampleInfo");
  const picker = el("samplePicker");
  const list = el("sampleList");
  const status = el("forecastStatus");
  const estimate = el("estimate");
  const toggle = el("terrain");
  estimate.setAttribute("aria-pressed",true);
  const offline = "후지산 4개 구역은 등고선, 구역 밖은 좌표 격자입니다. 도로 지도를 켜면 OpenStreetMap을 불러옵니다.";
  el("tileNote").textContent = offline;
  el("tiles").setAttribute("aria-pressed",false);
  el("tiles").textContent = "도로 지도 켜기";
  el("editor").hidden = true;
  el("forecast").hidden = false;
  for (const id of ["mapSettings", "planSummary", "guideNotes"]) el(id).open = false;
  el("locationDetail").open = true;

  function announce() {
    const judgment = pin ? el("pinText").textContent : el("candidate").textContent;
    status.textContent = [el("when").textContent, judgment, el("timeRows").textContent,
      ...Array.from(el("verdicts").children, item => item.textContent)].filter(Boolean).join(" · ");
  }
  function pause() {
    clearInterval(timer);
    timer = null;
    el("animate").textContent = "재생";
  }
  const lakeExample = demo && plan.target === "moon";
  const demoCenter = studioCenter ?? exampleCenter(plan.target);
  let searchOnLoad = !!studioCenter;
  el("lakeAccess").hidden = !lakeExample;
  el("guideCaution").hidden = !demo || lakeExample;
  el("edit").textContent = demo && !studioCenter ? "내 계획" : "조건 수정";
  el("guideDownload").hidden = true;
  function remember() {
    if (demo) return;
    const {lat, lng} = map.getCenter();
    const forecast = {plan: originalPlan, point: plan.id, pin, minute: Number(clock.value),
      center: [lat, lng], zoom: map.getZoom(), follow: el("track").getAttribute("aria-pressed") === "true"};
    history.replaceState({...history.state, forecast}, "");
  }
  const weather = weatherPanel(el("weather"));
  function close() {
    finder?.reset();
    if (demo && ["fuji-m31", "fuji-moon"].includes(new URLSearchParams(location.search).get("example"))) {
      const url = new URL(location.href);
      url.searchParams.delete("example");
      history.replaceState(history.state, "", url);
    }
    weather.close();
    window.removeEventListener("pagehide", remember);
    if (history.state?.forecast) history.replaceState({...history.state, forecast: null}, "");
    stopDates();
    pause();
    disposeField?.();
    disposeField = null;
    survey?.controller.abort();
    fujiData?.cancel();
    fujiData?.connect();
    survey = null;
    map?.remove();
    // 크기 변경 뒤 지연된 moveend가 닫힌 지도를 다시 그리지 않게 한다.
    map?.off();
    el("forecast").hidden = true;
    sharedEvidence.showEditor();
    el("editor").hidden = false;
    if (demo) {
      el(lakeExample ? "openMoonExample" : "openFujiExample").focus({preventScroll: true});
      window.scrollTo(0,0);
    } else jumpTo(el("options").hidden ? "settingsBlock" : "options");
  }
  try {
    map = L.map("geo",{minZoom:4,maxZoom:21,zoomAnimation:false}).setView(anchor,12);
    addTerrain(L, map);
    L.control.scale({imperial:false}).addTo(map);
    const grid = L.layerGroup().addTo(map);
    const relief = L.layerGroup().addTo(map);
    function updateRelief() {
      const layer = !tiles && detail.visible && !form.hidden && survey?.relief;
      if (!layer) relief.clearLayers();
      else if (!relief.hasLayer(layer)) {
        relief.clearLayers();
        relief.addLayer(layer);
      }
      el("reliefKey").hidden = !layer;
    }
    const view = L.layerGroup().addTo(map);
    const samples = L.layerGroup().addTo(map);
    picker.onkeydown = event => {
      if (event.key === "Escape" && picker.open) {
        event.preventDefault();
        picker.open = false;
        picker.querySelector("summary").focus();
      }
    };
    const area = L.layerGroup().addTo(map);
    const refresh = () => { if (!tiles) drawGrid(L,map,grid); };
    map.on("moveend",refresh);
    map.on("resize",() => { if (tracking()) near(); else refresh(); });
    el("tiles").onclick = () => {
      pause();
      if (tiles) {
        tiles.off("tileerror").remove();
        tiles = null;
        refresh();
        el("tileNote").textContent = offline;
      } else {
        grid.clearLayers();
        el("tileNote").textContent = "OpenStreetMap 배경 · 지형과 출입 가능 여부는 별도 확인이 필요합니다.";
        tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
          maxZoom:21,maxNativeZoom:19,
          attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
        }).on("tileerror",() => {
          el("tileNote").textContent = "배경 일부를 읽지 못했습니다. 도로 지도를 끄면 기본 지도로 돌아갑니다.";
        }).addTo(map);
      }
      updateRelief();
      el("tiles").setAttribute("aria-pressed",!!tiles);
      el("tiles").textContent = tiles ? "도로 지도 끄기" : "도로 지도 켜기";
    };

    const follow = on => el("track").setAttribute("aria-pressed",on);
    const tracking = () => el("track").getAttribute("aria-pressed")==="true";
    const index = () => Number(clock.value);
    // 숫자 입력란 왕복 시 마지막 몇 비트만 달라진 좌표 허용
    const sameCoordinate = (a,b) => Math.abs(a-b) <= 4 * Number.EPSILON * Math.max(1,Math.abs(a),Math.abs(b));
    const samePin = (a,b) => a === b || (a && b && sameCoordinate(a[0],b[0]) && sameCoordinate(a[1],b[1]));
    const fieldContext = () => ({
      pin, plan, model, terrainPlan, row:rows[index()], label:detail.label,
      survey:detail.visible && !form.hidden && survey?.sites ? survey : null,
      sampleVerdict: (site, result) => sampleVerdict(site, result, true),
      display, compass, roof, pack:fujiData?.pack
    });
    field = fieldCheck(L,map,fieldContext,pause);
    const records = shootingRecords(fieldContext,pause);
    disposeField = () => {
      field.dispose();
      records.reset();
    };
    finder = shotFinder((site, minute) => {
      pause();
      follow(false);
      clock.value = minute;
      const ll = [site.lat,site.lon];
      pick(ll);
      map.setView(ll, Math.max(14, map.getZoom()), {animate:false});
      jumpTo("mapBoard");
    }, pause, sampleVerdict);
    let evidence = sharedEvidence.records;
    sharedEvidence.showMap(records => {
      evidence = records;
      el("surveyAccess").textContent = records.length ? "접근은 표본별 별도 판정" : "접근 미확인";
      draw(index());
    });
    el("surveyAccess").textContent = evidence.length ? "접근은 표본별 별도 판정" : "접근 미확인";
    const here = () => rows[index()].c;
    const fit = points => map.fitBounds(points,{padding:[42,48],maxZoom:20,animate:false});
    function near() {
      follow(true);
      if (here()) fit([display(here().ll),...ring]);
      else fit(L.latLng(anchor).toBounds(plan.radiusKm*2000));
    }
    function stopAndGo(i) {
      pause();
      draw(i);
    }
    el("m31Sky").hidden = true;
    const showSky = plan.target === "M31" && skyPanel(el("m31Sky"), minute => {
      stopAndGo(minute);
      jumpTo("mapBoard");
    });
    const showRefraction = refractionPanel(pause);
    let skySite;
    // Firefox의 valueAsNumber가 긴 소수의 뒷자리를 반올림하므로 검증된 문자열을 직접 변환
    function readCoordinates({ elements: { lat, lon } }) {
      return [Number(lat.value), Number(lon.value)];
    }
    const coordinates = el("coordinates");
    coordinates.onsubmit = event => {
      event.preventDefault();
      if (!coordinates.reportValidity()) return;
      pick(readCoordinates(coordinates));
      map.panTo(display(pin), {animate:false});
      jumpTo("mapBoard");
    };
    function showDay(day, i, refresh = false) {
      if (!refresh) pause();
      rows = day.rows;
      plan = day.plan;
      clock.max = rows.length - 1;
      clock.value = i;
      ranges = day.ranges;
      for (const d of days) d.button.setAttribute("aria-pressed", d === day);
      const limits = centerLimits(plan);
      el("mapContext").textContent = `${detail.label} × ${body} · ${plan.date} · ${plan.focalLengthMm}\u00a0mm`;
      el("summary").textContent = `${detail.label} · ${plan.date} · ${zoneLabel(plan.timeZone, day.rows[0]?.time ?? new Date(plan.date))}  |  ${name} × ${body} · ${mode} · 오차 좌우 ±${limits.x}° · 상하 ±${limits.y}° · ${plan.focalLengthMm} mm · 카메라 해발 ${cameraHeight(plan)}` +
        (plan.foreground === "mountain" ? ` · 전경 ${plan.latitude}°, ${plan.longitude}° / ${plan.elevationM} m` : "") +
        (direction ? ` · 전경 방위 ${direction.az}° ±${direction.width}°` : "");
      draw(i);
    }
    const journey = el("journey");
    const trips = new Map();
    const departure = el("departure");
    const setup = el("setupMinutes");
    const repeat = el("repeatDeparture");
    function compareTrips(i) {
      if (!journey.open) return;
      repeat.hidden = !rows.some(r => r.label === departure.value + " (두 번째)");
      if (repeat.hidden) repeat.firstElementChild.selectedIndex = 0;
      const places = new Map();
      function add(ll, label, result, data) {
        const key = ll.join(",");
        if (!places.has(key)) places.set(key, {ll, targets:[]});
        let end = i;
        while (end < data.length && result.model.matches(data[end].sky,ll)) end++;
        places.get(key).targets.push({label, end:end === i ? null : end-1});
      }
      if (pin) add(pin,"고정 위치",detail,rows);
      for (const result of valid) {
        if (!result.visible) continue;
        const data = result.days.find(d => d.plan.date === plan.date).rows;
        if (data[i].c) add(data[i].c.ll,result.label,result,data);
      }
      const box = el("destinations");
      box.replaceChildren();
      if (!places.size) box.append("이 시각에 비교할 후보가 없습니다.");
      for (const [key,{ll,targets}] of places) {
        const section = el("destination").content.firstElementChild.cloneNode(true);
        section.querySelector("strong").textContent = `${targets.map(t => t.label).join(" · ")} / ${coords(ll)}`;
        const [travel,source] = section.querySelectorAll("input");
        const access = accessAt(evidence,ll,rows[i].time);
        const saved = trips.get(key);
        if (saved) [travel.value,source.value] = saved;
        const status = section.querySelector("[role=status]");
        function update() {
          const label = departure.value + (!repeat.hidden && repeat.firstElementChild.selectedIndex ? " (두 번째)" : "");
          const start = rows.findIndex(r => r.label === label);
          const reason = !travel.value ? "이동 시간 미확인" : !travel.validity.valid ? "이동 시간 확인 필요"
            : !setup.value || !setup.validity.valid ? "설치 시간 확인 필요" : start < 0 ? "현지 출발 시각 확인 필요" : "";
          status.replaceChildren(access.text);
          if (reason) return status.append(` · ${reason} · 시간 여유 미확인`);
          const clockAt = n => rows[n]?.label ?? new Intl.DateTimeFormat("ko-KR", {
            timeZone:plan.timeZone, month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hourCycle:"h23"
          }).format(new Date(+rows[0].time+n*60000));
          status.append(` · 이동 ${travel.value}분 (${source.value.trim() || "직접 예상"})`);
          for (const {label,end} of targets) {
            const {ready,deadline,margin,remaining} = shootingTime(start,travel.valueAsNumber,setup.valueAsNumber,i,end);
            const line = document.createElement("div");
            const target = margin < 0 ? `${-margin}분 늦음` : `${margin}분 여유`;
            const finish = remaining == null ? "목표 시각 구도 밖 · 종료 미확인"
              : `종료 ${clockAt(end)}까지 ` + (remaining < 0 ? `${-remaining}분 부족` : `${remaining}분 남음`);
            line.textContent = `${label} · 출발 마감 ${clockAt(deadline)} · 준비 완료 ${clockAt(ready)} · 목표 ${clockAt(i)}보다 ${target} · ${finish}`;
            status.append(line);
          }
        }
        section.oninput = () => {
          trips.set(key,[travel.value,source.value]);
          update();
        };
        box.append(section);
        update();
      }
    }
    journey.ontoggle = () => { pause(); compareTrips(index()); };
    journey.oninput = event => {
      if (!event.target.closest("#destinations")) compareTrips(index());
    };
    let holdTime = false;
    function mismatch(plan) {
      if ((!plan.direction && !direction) || (pin[0] === plan.latitude && pin[1] === plan.longitude)) return "";
      const { bearing } = foregroundAngles(plan, ...pin, plan.cameraM);
      return !inDirection(bearing, plan.direction, direction)
        ? `방향 불일치 · 실제 방위 ${bearing.toFixed(3)}° · 위치를 바꾸거나 정렬 지도에서 제한을 해제하세요.` : "";
    }
    function comparePin(i) {
      el("pinCompare").hidden = !pin || results.length < 2;
      if (el("pinCompare").hidden) return;
      el("holdSite").setAttribute("aria-pressed",!holdTime);
      el("holdTime").setAttribute("aria-pressed",holdTime);
      el("compareRows").replaceChildren(...results.map(result => {
        const row = document.createElement("div");
        const day = result.days?.find(d => d.plan.date === plan.date);
        row.className = "tools";
        const title = document.createElement("strong");
        title.textContent = result.label;
        row.append(title);
        const rejected = !result.error && mismatch(result.plan);
        if (result.error) {
          row.append(result.error);
        } else if (rejected) {
          row.append(rejected);
        } else if (holdTime) {
          const {sky,c} = day.rows[i];
          const hit = result.model.matches(sky,pin);
          const status = document.createElement("span");
          status.textContent = hit ? "현재 위치 일치 · 이동 불필요" : "현재 위치 구도 밖";
          row.append(status);
          if (c) {
            const {metres,bearing} = displacement(pin,c.ll);
            const direction = compass(bearing);
            row.append(metres < 0.5 ? "대표 후보까지 0 m" : `대표 후보까지 직선 ${direction} ${Math.round(metres)} m`);
          } else row.append("대표 후보 없음");
        } else {
          if (!day.windows.length) row.append("이 날짜에 일치 없음");
          for (const {start,end,best} of day.windows) {
            const wait = i < start ? `${start-i}분 대기` : i > end ? "종료됨" : "지금 일치";
            const button = document.createElement("button");
            button.textContent = `${rows[start].label}–${rows[end].label} · 최적 ${rows[best].label} · ${wait}`;
            button.onclick = () => {
              select(result);
              stopAndGo(best);
              map.panTo(display(pin),{animate:false});
              jumpTo("mapBoard");
            };
            row.append(button);
          }
        }
        return row;
      }));
    }
    el("holdSite").onclick = () => { pause(); holdTime = false; comparePin(index()); };
    el("holdTime").onclick = () => { pause(); holdTime = true; comparePin(index()); };
    function sampleScore(site, time, states) {
      const result = alignment(terrainPlan,site,time);
      const [,style,state] = sampleVerdict(site,result);
      if (matched(style)) return result.error;
      if (states && style !== "outside") states.add(state);
    }
    function pick(ll, append = false, preferred = plan.date, refresh = false) {
      if (!samePin(ll, pin)) field?.reset();
      if (ll) {
        for (const result of results) {
          for (const day of result.days?.slice(append ? -1 : 0) ?? []) {
            day.windows = intervals(day.rows,r => result.model.matches(r.sky,ll)?.error);
          }
        }
      }
      pin = ll;
      fixed = pin && detail.visible && !form.hidden && survey?.sites?.find(s => samePin([s.lat,s.lon],pin));
      if (!fixed && pin && detail.visible && !form.hidden && survey?.height) {
        fixed = viewpoint(terrainPlan, ...pin, survey.height, survey.tripod);
      }
      if (!demo) savedCamera = pin && {ll:pin, id:plan.id, latitude:plan.latitude, longitude:plan.longitude,
        elevationM:plan.elevationM, cameraM:plan.cameraM};
      if (pin) follow(false);
      coordinates.elements.lat.value = pin?.[0] ?? "";
      coordinates.elements.lon.value = pin?.[1] ?? "";
      el("unfix").hidden = !pin;
      if (showSky) skySite = pin && (fixed || { observer: new Astronomy.Observer(...pin, plan.cameraM) });
      el("usePin").disabled = !pin;
      el("rangeHeading").textContent = pin ? "고정 위치의 일치 시간" : "예상 후보가 있는 시간";
      const box = el("ranges");
      if (!append) {
        box.replaceChildren();
        el("dayMap").replaceChildren();
      }
      for (const day of append ? days.slice(-1) : days) {
        const data = day.rows;
        const states = new Set();
        day.ranges = pin && !fixed ? day.windows :
          intervals(data, r => fixed ? sampleScore(fixed,r.time,states) : r.c?.error);
        const button = document.createElement("button");
        day.button = button;
        button.textContent = day.plan.date;
        button.onclick = () => {
          const same = data.findIndex(r => r.label === rows[index()].label);
          showDay(day, same < 0 ? 0 : same);
        };
        el("dayMap").append(button);
        const section = document.createElement("div");
        section.className = "dayRow";
        const heading = document.createElement("strong");
        heading.textContent = `${day.plan.date} · ${data[0].label}–${data.at(-1).label} · ${data.length}분`;
        section.append(heading);
        for (const {start,end,best} of day.ranges) {
          function jump(label, i) {
            const go = document.createElement("button");
            go.textContent = label;
            go.onclick = () => {
              showDay(day, i);
              if (pin) map.panTo(display(pin),{animate:false});
              else near();
              jumpTo("mapBoard");
            };
            section.append(go);
          }
          const span = start===end ? data[start].label : data[start].label+"–"+data[end].label;
          jump(pin ? span+" · 최소 오차 "+data[best].label : span, pin ? best : start);
          if (pin && start !== end) {
            jump("시작 "+data[start].label, start);
            jump("종료 "+data[end].label, end);
          }
        }
        if (states.size) section.append([...states].join(" · "));
        else if (!day.ranges.length) section.append(pin ? "이날 1분 간격으로 확인한 고정 위치 일치 시각이 없습니다."
          : "이날 1분 간격으로 찾은 대표 후보가 없습니다.");
        box.append(section);
      }
      const current = days.find(d => d.plan.date === preferred) ?? days[0];
      const same = current.rows === rows ? index() : current.rows.findIndex(r => r.label === rows[index()].label);
      showDay(current, same < 0 ? 0 : same, refresh);
      const scope = fixed ? el("surveyRule").textContent : "기하 추정 · 지형 미검사";
      el("coverageDates").textContent = `${scope} · ${days.length}일 · 1분 간격`;
    }
    async function search(dates, filter) {
      if (!cancelSurvey.hidden) clearSurvey();
      const id = ++searchId;
      const preferred = plan.date;
      pause();
      const next = valid.map(result => ({
        result, days:[], model:createSearch({...result.plan, dateDirection:filter,
          mode:result.delft ? "center" : result.plan.mode})
      }));
      el("m31Sky").hidden = true;
      cancelDates.hidden = false;
      progress.textContent = dateProgress(dates, 0) + " · 이전 지도 표시 중";
      try {
        for (const [i, date] of dates.entries()) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (id !== searchId) return;
          const minutes = localMinutes(date,settings.timeZone);
          const ready = [];
          for (const {model, result} of next) {
            ready.push(forecastDay(model, {...result.plan,date}, minutes));
          }
          searchedDates = dates;
          direction = filter;
          terrainPlan.dateDirection = filter;
          for (const [j, item] of next.entries()) {
            item.days.push(ready[j]);
            Object.assign(item.result, {days:item.days, model:item.model});
          }
          ({days, model} = detail);
          pick(pin, i > 0, date === preferred ? date : plan.date);
          progress.textContent = dateProgress(dates, i + 1);
        }
        if (days.length > 1) fitAll();
      } catch (error) {
        if (id === searchId) progress.textContent += ` · 미계산 · ${error.message}`;
      } finally {
        if (id === searchId) cancelDates.hidden = true;
      }
    }
    function dot(ll,color,radius,fill,weight=2) {
      return L.circleMarker(ll,{color,radius,fillColor:fill,fillOpacity:1,weight,interactive:false}).addTo(view);
    }
    // 원거리 자료가 없어도 기본 범위의 구도 오차와 시간 여유는 계산한다.
    function matched(style) {
      return style === "passed" || style === "partial";
    }
    function sampleVerdict(site,result,cacheOnly = false) {
      if (result.state === "지평선 이하") return ["−", "outside", result.state];
      if (site.height.sourceAt) return fujiVerdict(site,result);
      if (result.far && result.error != null) return ["◐","partial","기본 범위 통과 · 원거리 지형 미확인"];
      if (result.error != null) return ["✓","passed","통과"];
      if (result.state.includes("가림")) return ["×","blocked",result.state];
      if (result.state==="반경 밖") return ["○","unchecked","미검사 · 반경 밖"];
      if (!delft && site.ground===undefined)
        return ["○","unchecked",cacheOnly ? "미검사 · 이미 읽은 표고 자료 없음" : "미검사 · 표고 요청 실패"];
      if (result.state==="자료 부족") return ["?","missing",result.state];
      if (result.state==="방향 불일치") return ["−","outside",`${result.state} · ${site.az.toFixed(3)}°`];
      return ["−","outside","구도 밖"];
    }
    function surveyRule() {
      const packed = !delft && !!fujiData?.pack;
      el("surveyRule").textContent = delft ? `델프트 · ${basis} · 건물 135 m · ${plan.mode === "outline" ? "전체 윤곽" : "중심"}` :
        (packed ? "Z15 지형·건물 검사" : "지형 검사") + " · 지면 + 1.6 m · " +
        (plan.target==="moon" ? criterion[terrainRule.moonCriterion] : `${body} 중심`) +
        (packed ? " · 표본 사이 미검사" : " · 건물 가림 미확인");
      el("surveyWarning").textContent = delft ? "" : packed ? "표본 사이 미검사 · " : "건물 가림 미확인 · ";
      el("basicLegend").hidden = packed;
      el("surfaceOption").hidden = !packed || plan.foreground !== "mountain" ||
        !/^후지산 DEM(?:5[ABC]|10B)$/.test(plan.source);
      terrainPlan.demSurface = !el("surfaceOption").hidden && surfaceRule.checked;
      showGuide();
    }
    const margin = el("siteMargin");
    const keepSite = el("keepSite");
    const clearSite = el("clearSite");
    keepSite.onclick = () => {
      pause();
      survey.reference = {site:fixed, rows, ranges};
      drawSamples();
      clearSite.focus();
    };
    clearSite.onclick = () => {
      pause();
      survey.reference = null;
      drawSamples();
      keepSite.focus();
    };
    function showMargin(checks, selected) {
      const spacing = delft ? 10 : 250;
      const minute = index();
      const reference = survey.reference;
      margin.hidden = false;
      keepSite.disabled = reference?.site === fixed;
      clearSite.hidden = !reference;
      el("marginHeading").textContent = `${rows[minute].label} · 위치와 시간 여유 · 표본 간격 ${spacing} m`;
      const cards = el("marginCards");
      cards.replaceChildren();
      function card(title, position, windows) {
        const site = survey.sites[position];
        const check = checks[position];
        const neighbors = surveyNeighbors(position, spacing);
        const passed = neighbors.filter(n => n.index !== null && checks[n.index].style === "passed").length;
        const node = document.createElement("article");
        const heading = document.createElement("strong");
        heading.textContent = `${title} · ${coords([site.lat,site.lon])}`;
        const error = matched(check.style) ? `${check.error.toFixed(3)}°` : "—";
        node.append(heading, document.createElement("br"), `${check.symbol} ${check.state}`,
          document.createElement("br"), `구도 오차 ${error} · 주변 통과 ${passed}곳`);
        const span = matched(check.style) && windows.find(w => w.start <= minute && minute <= w.end);
        const timing = !span ? "—" : span.start === span.end ? `${rows[minute].label} 한 시각만 통과` :
          `${rows[span.start].label}–${rows[span.end].label} · 이전 ${minute-span.start}분 / 이후 ${span.end-minute}분`;
        node.append(document.createElement("br"), "시간 여유 " + (check.style === "partial" ? "기본 범위 기준 · " : "") + timing);
        const list = document.createElement("ul");
        for (const n of neighbors) {
          const li = document.createElement("li");
          const neighbor = n.index === null ? null : checks[n.index];
          const label = !neighbor ? "구역 밖" : neighbor.style === "passed" ? "✓ 통과" :
            `${neighbor.symbol} ${neighbor.state}`;
          li.textContent = `${n.direction} ${Number(n.metres.toFixed(1))} m · ${label}`;
          list.append(li);
        }
        node.append(list);
        cards.append(node);
      }
      card(reference?.site === fixed ? "고정 위치 · 비교 기준" : "고정 위치",selected,ranges);
      if (reference && reference.site !== fixed) {
        if (reference.rows !== rows) {
          reference.rows = rows;
          reference.ranges = intervals(rows, row => sampleScore(reference.site,row.time));
        }
        card("비교 기준",survey.sites.indexOf(reference.site),reference.ranges);
      }
    }
    function drawSamples() {
      updateRelief();
      const selectedIndex = survey?.sites?.indexOf(fixed) ?? -1;
      margin.hidden = form.hidden || !detail.visible || selectedIndex < 0;
      const zoomedOut = map.getZoom() < (delft ? 18 : 14);
      picker.hidden = form.hidden || !detail.visible || !survey?.sites;
      el("focusPass").hidden = el("sampleFocus").hidden = el("sampleLegend").hidden = picker.hidden || delft;
      el("geo").classList.toggle("focusPass", !picker.hidden && !delft && el("focusPass").getAttribute("aria-pressed") === "true");
      el("matchKey").textContent = survey?.dem?.sourceAt ? "구도·지형·건물 통과" : "구도·지형 통과 · 건물 미확인";
      el("buildingKey").hidden = !survey?.dem?.sourceAt;
      el("surveyView").hidden = !survey?.dem?.sourceAt;
      showGuide();
      if (picker.hidden || delft) finder.reset();
      if (picker.hidden) {
        picker.open = false;
        list.replaceChildren();
      }
      if (form.hidden || !detail.visible || !survey?.sites || zoomedOut) {
        samples.clearLayers();
        markers.length = 0;
      }
      if (detail.terrain) detail.terrain.textContent = "○ 미검사";
      if (form.hidden) {
        info.textContent = "";
        return;
      }
      const {label,time} = rows[index()];
      if (!detail.visible) {
        info.textContent = `${label} · ${detail.label} 숨김 · 지형 표본도 숨겼습니다.`;
        return;
      }
      info.textContent = `${label} · 미검사 · 구역을 검사하거나 표본을 선택하세요.`;
      if (!survey) return;
      const packed = !!survey.dem?.sourceAt;
      const source = packed ? "" : terrainSourceText(survey.dem);
      const dem = packed ? " · 후지산 Z15 (5 m급 · 10 m급 보완)" : source ? ` · ${source}` : "";
      if (survey.failed) {
        info.textContent = `${label}${dem} · 선택 구역 미검사 · ${survey.dem?.notice || "자료 요청 실패"}` +
          (survey.dem?.retry === false ? "" : " · 구역 검사를 다시 시도하세요.");
        return;
      }
      if (!survey.sites) {
        info.textContent = `${label} · 표고를 읽는 중 · 미검사`;
        return;
      }
      let fixedResult;
      const checks = [];
      let sampleDetail = pin && !fixed ? " · 고정 위치 미검사" : "";
      const counts = {passed:0, partial:0, blocked:0, building:0, missing:0, unchecked:0, outside:0};
      survey.sites.forEach((site,i) => {
        const ll = [site.lat,site.lon];
        const selected = fixed === site;
        const result = alignment(terrainPlan,site,time);
        const [symbol,style,state] = sampleVerdict(site,result);
        if (selected) fixedResult = inspectFujiSky(site,result);
        counts[style]++;
        checks.push({symbol,style,state,error:result.error});
        const onlineCell = packed ? null : survey.dem?.cellSource?.(site.lat,site.lon);
        const heights = delft && roof.mode === "direct" ? basis : Number.isFinite(site.eye)
          ? `${survey.dem?.sourceAt ? survey.dem.sourceAt(site.lat,site.lon) + " · " : ""}지면 해발 ${site.ground.toFixed(2)} m + 지상 ${site.tripodM} m = 눈높이 해발 ${site.eye.toFixed(2)} m`
          : "지면·눈높이 해발 미확인";
        const access = accessAt(evidence,ll,time);
        const description = ` · ${coords(ll)} · ${state} · ${heights} · ${access.text} · ` +
          (site.scene ? site.scene.terrain + " · " : "") + buildingText(result.buildings,site,selected ? fixedResult : result) +
          coverage(site.trace) + coverage(result.far ?? result.trace ?? result.skyTrace) +
          (onlineCell ? ` · 표고 출처 ${onlineCell.name} ${onlineCell.spacing}` : "");
        if (selected) {
          sampleDetail = description;
          if (detail.terrain) detail.terrain.textContent = `${symbol} ${state}`;
        }
        let choice = list.children[i];
        if (!choice) {
          choice = document.createElement("button");
          choice.type = "button";
          choice.onclick = event => {
            if (field?.mark(ll)) return;
            pick(ll);
            map.setView(display(ll), Math.max(delft ? 18 : 14, map.getZoom()), {animate:false});
            // 키보드로 연속 선택할 때는 목록의 초점과 Esc 복귀 경로를 보존한다.
            if (event.detail) jumpTo("mapBoard");
          };
          list.append(choice);
        }
        const reference = survey.reference?.site === site;
        choice.textContent = (reference ? "비교 기준 · " : "") + `${symbol} ${state} · ${coords(ll)}`;
        choice.dataset.state = style;
        choice.setAttribute("aria-pressed",selected);
        if (zoomedOut) return;
        if (!markers[i]) {
          const icon = L.divIcon({className:"sample",iconSize:[18,18]});
          const marker = L.marker(ll,{icon}).on("click",() => { if (!field?.mark(ll)) pick(ll); }).addTo(samples);
          markers[i] = marker.getElement();
          markers[i].addEventListener("keydown",event => {
            const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-11,ArrowDown:11}[event.key];
            if (step) {
              event.preventDefault();
              event.stopPropagation();
              markers[i+step]?.focus();
              return;
            }
            if (event.key!=="Enter" && event.key!==" ") return;
            event.preventDefault();
            event.stopPropagation();
            if (!field?.mark(ll)) pick(ll);
          });
        }
        const node = markers[i];
        node.tabIndex = selected || (i===0 && !survey.sites.includes(fixed)) ? 0 : -1;
        node.classList.toggle("reference-site",reference);
        const title = (reference ? "비교 기준 · " : "") + label + description;
        node.title = title;
        node.textContent = symbol;
        node.dataset.state = style;
        node.dataset.access = access.excluded ? "excluded" : access.open ? "open" : "unknown";
        node.setAttribute("aria-label",title);
        node.setAttribute("aria-pressed",selected);
      });
      if (selectedIndex >= 0) showMargin(checks,selectedIndex);
      const rule = delft ? "구도·가림 검사" : packed ? "구도·지형·건물" : "지형";
      const blocked = packed ? `지형 가림 ${counts.blocked}곳 · 건물 가림 ${counts.building}곳` : `가림 ${counts.blocked}곳`;
      info.textContent = `${label}${dem} · 선택 구역 ${rule} 통과 ${counts.passed}/${survey.sites.length}` +
        (counts.partial ? ` · 기본 범위만 통과 ${counts.partial}곳 (원거리 미확인)` : "") +
        ` · 구도 밖 ${counts.outside}곳 · ${blocked} · 자료 부족 ${counts.missing}곳 · 미검사 ${counts.unchecked}곳` +
        " · 표본 사이와 구역 밖은 미검사" + sampleDetail.replaceAll(" m","\u00a0m") +
        (survey.dem?.notice ? ` · ${packed ? "자료" : "표고"}: ${survey.dem.notice}` : "") +
        (survey.dem?.retry ? " · 구역 검사를 다시 시도하세요." : "") +
        (zoomedOut ? " · 지도를 확대하면 표본이 표시됩니다." : "");
      if (!delft) finder.show({
        sites:survey.sites, rows, minute:index(), plan:{...terrainPlan, date:plan.date}, evidence, packed, fixed,
      }, checks, counts, fixedResult);
      const current = survey;
      if (current.loading) return fixedResult;
      current.loading = current.dem?.load();
      current.loading?.then(() => {
        if (survey !== current) return;
        current.loading = undefined;
        if (current.reference) current.reference.rows = null;
        if (fixed) pick(pin,false,plan.date,true);
        else {
          drawSamples();
          field?.update();
          records.update();
        }
      }).catch(error => {
        if (survey !== current) return;
        clearSurvey();
        info.textContent = `미검사 · ${error.message} · 구역 검사를 다시 시도하세요.`;
      });
      return fixedResult;
    }
    map.on("zoomend",drawSamples);
    function surveyCenter() {
      const center = readCoordinates(form);
      return samePin(center,pin) ? pin : center;
    }
    function previewArea(focus) {
      area.clearLayers();
      if (delft || form.hidden) return;
      const {lat,lon} = form.elements;
      const valid = lat.validity.valid && lon.validity.valid;
      el("runSurvey").disabled = !valid;
      el("areaHint").textContent = valid
        ? "11열 × 7행 · 중심에서 동서 ±1,250 m, 남북 ±750 m · 지도를 옮겨도 구역은 유지됩니다. 일본 국토지리원 지원 구역 밖은 미지원으로 표시합니다."
        : `중심 위도 ${lat.min}~${lat.max}°, 경도 ${lon.min}~${lon.max}°를 입력하세요.`;
      if (!valid) return;
      const center = surveyCenter();
      const points = surveyGrid((east,south) => samplePosition(...center,east,south),250);
      const bounds = L.latLngBounds(points);
      L.rectangle(bounds,{color:"#794417",weight:2,dashArray:"6 4",fillOpacity:0.04,
        interactive:false,className:"survey-area"}).addTo(area);
      if (!survey) {
        L.circleMarker(center,{radius:5,color:"#794417",fillOpacity:1,interactive:false})
          .bindTooltip(`검사 중심 ${coords(center)}`,{permanent:true,direction:"top",offset:[0,-9]}).addTo(area);
      }
      if (focus && !map.getBounds().contains(bounds)) fit(points);
    }
    function clearSurvey() {
      survey?.controller.abort();
      survey = undefined;
      cancelSurvey.hidden = true;
      surveyProgress.textContent = "";
      info.textContent = "";
      if (fixed) pick(pin);
      else {
        field?.update();
        records.update();
      }
      drawSamples();
    }
    cancelSurvey.onclick = () => {
      const status = surveyProgress.textContent;
      clearSurvey();
      surveyProgress.textContent = `취소 · ${status}`;
    };
    async function checkArea(returnToMap = false) {
      pause();
      clearSurvey();
      if (!form.reportValidity()) return;
      const [lat,lon] = surveyCenter();
      const pending = {controller:new AbortController()};
      survey = pending;
      const { signal } = pending.controller;
      const points = surveyGrid((east,south) => [east,south], delft ? 10 : 250);
      function progress(count) {
        surveyProgress.textContent = `${!delft && fujiData?.pack ? "지형·건물" : "지형"} 표본 ${count}/${points.length}곳 완료 · 미검사 ${points.length-count}곳`;
        showGuide();
      }
      cancelSurvey.hidden = false;
      progress(0);
      follow(false);
      previewArea(false);
      const size = map.getSize();
      const zoom = demo && size.x >= 700 && size.y >= 425 ? 15 : 14;
      map.setView([lat,lon],delft ? 19 : zoom);
      drawSamples();
      let height;
      try {
        height = delft ? delftHeight(roof.mode === "flat" ? null : await loadDelftGrid(signal), roof.mode, plan.cameraM)
          : await terrain(lat,lon,{signal, pack:fujiData?.pack});
        if (signal.aborted) return;
        pending.tripod = delft && roof.mode === "ground" ? roof.tripod : 1.6;
        const guide = fieldShot ? await loadGround(signal) : null;
        const sites = [];
        for (let i = 0; i < points.length; i += 11) {
          const row = points.slice(i,i+11);
          const sample = ([east,south]) => sampleAt(terrainPlan,lat,lon,height,east,south,pending.tripod);
          let batch;
          do {
            if (signal.aborted) return;
            batch = row.map(sample);
            if (height.sourceAt) for (const site of batch) alignment(terrainPlan,site,rows[index()].time);
          } while (await height.load?.());
          if (signal.aborted) return;
          if (guide) for (const site of batch) site.mapGround = groundAt(guide,[site.lat,site.lon]);
          sites.push(...batch);
          progress(sites.length);
          if (sites.length < points.length) {
            await new Promise(resolve => setTimeout(resolve, 0));
            if (signal.aborted) return;
          }
        }
        if (delft) survey.height = height;
        else survey.dem = height;
        // 일본 표고 타일의 결측값(NaN)과 타일 요청 실패(undefined)를 구분한다.
        if (!delft && !height.sourceAt && sites.every(site => site.ground===undefined)) {
          survey.failed = true;
          progress(0);
        } else survey.sites = sites;
      } catch {
        if (survey!==pending) return;
        survey.failed = true;
      } finally {
        if (survey === pending) cancelSurvey.hidden = true;
      }
      if (survey !== pending || signal.aborted) return;
      if (survey.sites && survey.dem?.sourceAt) {
        try { survey.relief = surveyRelief(L, map, survey.sites, survey.dem); }
        catch { surveyProgress.textContent += " · 등고선 배경을 그릴 수 없습니다."; }
      }
      if ((demo || fieldShot) && !pin && survey.sites && survey.dem?.sourceAt) {
        const center = survey.sites[Math.floor(survey.sites.length / 2)];
        pick([center.lat, center.lon]);
      } else if (pin) pick(pin);
      else drawSamples();
      if (searchOnLoad && survey.sites && survey.dem?.sourceAt && fujiData?.pack) {
        searchOnLoad = false;
        finder.findDay();
      }
      status.textContent = info.textContent;
      if (returnToMap && survey.sites && !form.hidden) {
        const trigger = el("runSurvey").getBoundingClientRect();
        if (trigger.bottom > el("resultNav").offsetHeight && trigger.top < innerHeight) jumpTo("mapBoard");
      }
    }
    let areaSelected;
    function changeArea() {
      pendingCheck = false;
      clearSurvey();
      if (delft) return;
      pause();
      follow(false);
      areaSelected = true;
      previewArea(true);
    }
    function useCenter([lat,lon]) {
      form.elements.lat.value = lat;
      form.elements.lon.value = lon;
      changeArea();
    }
    function useView() {
      const {lat,lng} = map.getCenter();
      useCenter([lat,world(lng)]);
    }
    el("useView").onclick = useView;
    el("usePin").onclick = () => useCenter(pin);
    form.oninput = event => {
      if (event.target.name === "lat" || event.target.name === "lon") changeArea();
    };
    form.onsubmit = event => {
      event.preventDefault();
      if (!delft && fujiData) fujiData.ready.then(() => {
        if (!delft && !form.hidden) checkArea(true);
      });
      else checkArea(true);
    };
    el("focusPass").setAttribute("aria-pressed", true);
    el("focusPass").onclick = () => {
      el("focusPass").setAttribute("aria-pressed", el("focusPass").getAttribute("aria-pressed") !== "true");
      drawSamples();
    };
    el("surveyView").onclick = () => {
      useView();
      checkArea();
    };
    el("mapDay").onclick = () => {
      finder.findDay();
      jumpTo("timeBoard");
    };
    const action = el("guideAction");
    const surfaceRule = el("surfaceRule");
    let pendingCheck = false;
    function showGuide() {
      const nearFuji = plan.foreground === "mountain" && inFuji(plan.latitude,plan.longitude);
      el("fujiGuide").hidden = !nearFuji || !detail.visible;
      if (!nearFuji || !detail.visible) return;
      const checked = survey?.sites && !form.hidden;
      const loading = survey && !checked && !survey.failed && !form.hidden;
      const packed = !!fujiData?.pack;
      const ready = checked && packed;
      action.hidden = !!ready;
      action.classList.toggle("primary", demo && !pin);
      if (survey?.failed) el("guideNotes").open = true;
      const example = studioCenter ? "다누키호 · "+plan.name+" × 달" : lakeExample ? "다누키호 남쪽 호숫가 · 후지산 × 달" : demo ? "후지산 남동 능선 × M31" : "후지산 촬영지 찾기";
      el("guideTitle").textContent = example + (ready ? " · 지형·건물 검사 완료" : "");
      el("guideText").textContent = [
        studioCenter ? (ready ? "선택한 구도를 기준으로 현재 구역에서 촬영할 수 있는 시각을 비교하세요." :
          "선택한 구도와 시각을 가져왔습니다. 촬영지 주변의 지형과 건물 가림을 다시 검사하세요.") :
        lakeExample ? "남쪽 호숫가에서 후지산 남서 사면 위에 달을 맞춥니다. 출입과 촬영 허가는 현장 공지를 확인하세요." :
          demo && "남동쪽 능선을 기준으로 한 구도 연습입니다.",
        loading ? surveyProgress.textContent : survey?.failed ? "구역을 검사하지 못했습니다. 자료와 범위를 확인한 뒤 다시 시도하세요." :
          ready ? "✓는 구도와 시선이 맞는 표본입니다. 표본 사이는 미검사이며 수면·수목·출입 조건은 따로 확인하세요." :
          packed ? "지도에서 선택한 구역 77곳을 지상 1.6 m 기준으로 검사합니다." :
          "온라인 표고는 건물 가림을 판정하지 않습니다. 후지산 자료를 적용하면 77곳의 지형과 건물을 함께 검사합니다.",
        packed && terrainPlan.demSurface && "전경이 속한 표고 셀 안에서는 능선 표면을 추정합니다.",
      ].filter(Boolean).join(" ");
      action.disabled = !!loading || !!fujiData?.busy;
      const available = fujiData?.available ?? (document.querySelector('meta[name="fuji-pack"]') ? "download" : "file");
      action.textContent = loading ? "검사 중" : ready ? "촬영 후보 보기" : packed ? "이 구역 검사" :
        available === "cached" ? "저장 자료로 검사" : available === "download" ? "지형·건물 받기 · 62.3 MB" :
          fujiData ? "후지산 ZIP 불러오기" : "지형·건물 자료 선택";
    }
    function dataProgress(message, busy) {
      if (survey === null) return;
      el("guideDownload").hidden = !busy && !!fujiData.pack;
      el("guideCancel").hidden = !busy;
      el("guideDetails").hidden = busy;
      el("guideProgress").textContent = message;
      if (!busy && !fujiData.pack) pendingCheck = false;
      showGuide();
    }
    function checkSelectedArea() {
      if (survey === null || form.hidden || !detail.visible || !fujiData.pack) return;
      if (survey?.sites && survey.dem?.sourceAt) {
        jumpTo("viewBoard");
        return;
      }
      checkArea();
    }
    action.onclick = async () => {
      const firstCenter = form.hidden && !areaSelected && !demo && (pin || here()?.ll);
      if (form.hidden) toggle.click();
      if (!fujiData) return;
      if (firstCenter) useCenter(firstCenter);
      await fujiData.ready;
      if (survey === null || form.hidden) return;
      if (fujiData.pack) return checkSelectedArea();
      pendingCheck = true;
      if (fujiData.available === "file") {
        el("fujiData").open = true;
        el("guideDownload").hidden = false;
        el("guideCancel").hidden = true;
        el("guideDetails").hidden = false;
        el("guideProgress").textContent = "ZIP이 없으면 자료 선택에서 GitHub 다운로드를 이용하세요.";
      }
      fujiData.activate();
    };
    el("guideCancel").onclick = () => fujiData?.cancel();
    el("guideDetails").onclick = () => {
      el("fujiData").open = true;
      el("fujiData").scrollIntoView({ block:"center" });
    };
    surfaceRule.onchange = () => {
      terrainPlan.demSurface = !el("surfaceOption").hidden && surfaceRule.checked;
      clearSurvey();
    };
    toggle.onclick = () => {
      form.hidden = !form.hidden;
      if (form.hidden) pendingCheck = false;
      if (form.hidden && !cancelSurvey.hidden) clearSurvey();
      toggle.setAttribute("aria-expanded",!form.hidden);
      if (delft && !form.hidden && !survey) return checkArea();
      if (!delft && !form.hidden && !fujiData) {
        fujiData = useFujiData(() => {
          if (delft || survey === null) return;
          surveyRule();
          clearSurvey();
          if ((pendingCheck || demo || fieldShot) && fujiData.pack && !form.hidden) checkSelectedArea();
          pendingCheck = false;
        }, ({lat, lon}) => useCenter([lat, lon]));
        fujiData.watch(dataProgress);
        fujiData.ready.then(() => {
          if (survey === null) return;
          surveyRule();
          if ((demo || fieldShot) && fujiData.pack && !survey && !form.hidden) checkSelectedArea();
        });
      }
      if (!delft && !form.hidden && !areaSelected) return demo ? useCenter(demoCenter) : useView();
      previewArea(false);
      if (pin) pick(pin);
      else drawSamples();
    };
    estimate.onclick = () => {
      estimate.setAttribute("aria-pressed",estimate.getAttribute("aria-pressed")!=="true");
      draw(index());
    };
    const timeStep = el("timeStep");
    const fitTimes = el("fitTimes");
    timeStep.value = "0";
    timeStep.onchange = () => stopAndGo(index());
    function compareTimes(i, estimated) {
      const step = Number(timeStep.value);
      const box = el("timeComparison");
      const list = el("timeRows");
      list.replaceChildren();
      fitTimes.hidden = true;
      fitTimes.onclick = null;
      box.hidden = !step;
      if (!step) return;
      if (!estimated || !detail.visible) {
        list.textContent = "비교하려면 기하 추정과 상세 기준 전경을 켜세요.";
        return;
      }
      const current = rows[i];
      const points = [...ring];
      if (current.c) points.push(display(current.c.ll));
      const limits = centerLimits(plan);
      for (const delta of [-step, 0, step]) {
        const before = delta < 0;
        const time = +current.time + delta * 60000;
        const day = days.find(d => time >= +d.rows[0].time && time <= +d.rows.at(-1).time);
        const row = day?.rows[(time - day.rows[0].time) / 60000];
        const color = !delta ? detail.style.color : before ? "#3344a3" : "#aa3610";
        const item = document.createElement("div");
        const heading = document.createElement("strong");
        heading.style.setProperty("--tone",color);
        heading.style.setProperty("--line",!delta ? "solid" : before ? "dashed" : "dotted");
        const label = row ? (day.rows === rows ? "" : day.plan.date.slice(5) + " ") + row.label : "";
        heading.textContent = [delta ? Math.abs(delta) + (before ? "분 전" : "분 후") : "현재", label].join(" ");
        item.append(heading);
        list.append(item);
        if (!row?.sky) {
          const local = new Intl.DateTimeFormat("sv-SE",{timeZone:plan.timeZone}).format(time);
          item.append(searchedDates.includes(local) ? "미계산" : "검색 날짜 밖");
          continue;
        }
        if (!row.c) {
          item.append(row.sky.altitude < minCandidateAltitude ? "계산 고도 밖" : "대표 후보 없음");
        } else if (!delta) {
          item.append("기준 대표점");
        } else {
          const edge = model.region(row.sky,row.c).map(display);
          if (edge.length) {
            const line = limits.x && limits.y ? [...edge,edge[0]] : edge;
            L.polyline(line,{className:"time-edge",color,weight:3,dashArray:before ? "9 6" : "1 6",
              interactive:false,smoothFactor:0}).addTo(view);
            const tip = edge.reduce((a,b) => (before ? a[0] > b[0] : a[0] < b[0]) ? a : b);
            L.tooltip({permanent:true,direction:before ? "top" : "bottom",className:"edge-label"})
              .setLatLng(tip).setContent(label).addTo(view);
            points.push(...edge);
          } else item.append("경계 없음 · 오차 0° · ");
          if (current.c) {
            const {metres,bearing} = displacement(current.c.ll,row.c.ll);
            item.append(metres < .5 ? "같은 대표점" : `현재에서 ${compass(bearing)} ${Math.round(metres)} m`);
          } else item.append("현재 대표점 없어 거리 미계산");
        }
        if (pin) {
          const match = !mismatch(plan) && model.matches(row.sky,pin);
          item.append(document.createElement("br"),match ? "✓ 고정 위치 일치" : "− 고정 위치 구도 밖");
        }
      }
      fitTimes.hidden = points.length < 2;
      fitTimes.onclick = () => { pause(); follow(false); fit(points); jumpTo("mapBoard"); };
    }
    function draw(i) {
      clock.value = i;
      weather.update({row:rows[i], pin, anchor, days, plan});
      compareTrips(i);
      if (showSky) showSky(skySite, rows, ranges, i);
      showRefraction({ ...plan, dateDirection: direction, contactToleranceDeg: terrainRule.contactToleranceDeg }, pin, rows, i);
      comparePin(i);
      const {label,sky,c,time} = rows[i];
      const sun = model.sunAltitude(time);
      const light = sun>=0 ? "낮" : sun>=-18 ? "박명" : "밤";
      el("light").classList.toggle("warn",sun>=-18);
      el("light").textContent = `전경 기준 ${light} · 태양 고도 ${sun.toFixed(1)}°` +
        (sun>=-18 ? " · 밝은 하늘에서는 구도가 맞아도 대상이 보이지 않을 수 있습니다." : "");
      clock.setAttribute("aria-valuetext",label);
      el("when").textContent = label;
      el("previous").disabled = i===0;
      el("forward").disabled = i===rows.length-1;
      el("fixCandidate").disabled = el("near").disabled = !c;
      el("fixCandidate").classList.toggle("primary", !pin && !demo);
      el("nextMatch").classList.toggle("primary", !!pin || !c);
      const next = ranges.find(range => range.start>i);
      el("nextMatch").textContent = next
        ? (pin ? "고정 위치 다음 일치 " : "다음 후보 구간 ") + rows[next.start].label
        : pin && ranges.length ? "고정 위치 시간대 보기" : "다른 시간대 찾기";
      el("nextMatch").onclick = () => {
        if (!next) {
          pause();
          jumpTo("timeBoard");
          return;
        }
        stopAndGo(next.start);
        if (pin) map.panTo(display(pin),{animate:false});
        else near();
        revealMap();
      };
      view.clearLayers();
      const estimated = estimate.getAttribute("aria-pressed")==="true";
      if (estimated && detail.visible) for (const day of days) {
        if (day.rows === rows) continue;
        const other = day.rows.find(r => r.label === label);
        if (!other?.c) continue;
        L.circleMarker(display(other.c.ll), {color:"#245888", radius:7, fillOpacity:0.8,
          bubblingMouseEvents:false}).addTo(view).bindTooltip(`${day.plan.date} ${label}`)
          .on("click", () => {
            if (field?.mark(other.c.ll)) return;
            showDay(day,day.rows.indexOf(other));
            pick(other.c.ll);
          });
      }
      for (const item of el("key").querySelectorAll("span:nth-child(-n+2)")) item.hidden = !estimated;
      ring = c ? model.region(sky,c).map(display) : [];
      el("verdicts").replaceChildren();
      for (const item of valid) {
        item.terrain = null;
        if (!item.visible) continue;
        const row = item.days.find(day => day.plan.date === plan.date).rows[i];
        const {color, dashArray} = item.style;
        if (pin && compare) {
          const hit = item.model.matches(row.sky,pin);
          const verdict = document.createElement("li");
          verdict.style.setProperty("--ink",color);
          item.terrain = document.createElement("span");
          item.terrain.textContent = "○ 미검사";
          const estimate = mismatch(item.plan) || (hit ? "일치" : "밖");
          verdict.append(`${item.label} · 기하 추정 ${estimate} · ${survey?.dem?.sourceAt ? "지형·건물" : "지형"} `,item.terrain);
          el("verdicts").append(verdict);
        }
        if (!estimated || !row.c) continue;
        const point = display(row.c.ll);
        const area = item===detail ? ring : item.model.region(row.sky,row.c).map(display);
        const origin = display([item.plan.latitude,item.plan.longitude]);
        L.polyline([origin,point],{color:"#244957",dashArray:"5 5",weight:2,interactive:false}).addTo(view);
        const limits = centerLimits(item.plan);
        if (area.length && (!limits.x || !limits.y)) {
          L.polyline(area,{className:"forecast-area",color,weight:2,dashArray,interactive:false,smoothFactor:0}).addTo(view);
        } else if (area.length) L.polygon(area,{className:"forecast-area",color,weight:2,dashArray,
          fillColor:compare ? color : "url(#estimated)",fillOpacity:compare ? 0.23 : 1,
          interactive:false,smoothFactor:0}).addTo(view);
        L.circleMarker(point,{color:"#92390c",radius:8,fillColor:"#ff9b34",fillOpacity:1,
          weight:3,bubblingMouseEvents:false}).addTo(view).on("click", () => {
            if (field?.mark(row.c.ll)) return;
            select(item);
            pick(row.c.ll);
          });
        if (compare) {
          const n = item.plan.number;
          const icon = L.divIcon({className:"forecast-number",iconSize:[24,24],
            iconAnchor:[n%2 ? 38 : -14,n<=2 ? 38 : -14],html:String(n)});
          L.marker(point,{icon,interactive:false,keyboard:false}).addTo(view)
            .getElement().style.setProperty("--ink",color);
        }
      }
      compareTimes(i,estimated);
      const paths = el("accessPaths");
      paths.replaceChildren();
      if (estimated && detail.visible) for (const section of walkwaySections(evidence,ring,time)) {
        const {excluded,open,points,mid,metres,info,label} = section;
        const button = document.createElement("button");
        button.textContent = `${label} · ${Math.round(metres)} m · ${info}`;
        button.onclick = () => {
          if (field?.mark(mid)) return;
          pick(mid);
          map.panTo(display(mid), { animate:false });
          jumpTo("mapBoard");
        };
        paths.append(button);
        L.polyline(points.map(display), {
          className:excluded ? "access-excluded" : open ? "access-open" : "access-unknown",
          color:excluded ? "#ab3114" : "#003d42", weight:6, lineCap:"butt",
          dashArray:!excluded && !open ? "5 4" : null, bubblingMouseEvents:false,
        }).addTo(view).on("click", () => {
          el("accessPanel").open = true;
          button.focus();
        });
      }
      if (c) {
        const point = display(c.ll);
        if (tracking() && detail.visible) map.panTo(point,{animate:false});
        el("candidate").textContent = `기하 추정 · 예상 촬영지 ${coords(c.ll)} · ${name}까지 ${Math.round(c.metres).toLocaleString("ko")} m · 방위각 ${c.bearing.toFixed(2)}°`+
          (ring.length ? "" : " · 오차 0°로 지점만 표시") + " · " + accessAt(evidence,c.ll,time).text;
      } else {
        const reason = sky.altitude < minCandidateAltitude
          ? `전경 기준 ${body} 고도 ${sky.altitude.toFixed(1)}°로 계산 범위 밖입니다(하한 ${minCandidateAltitude}°).`
          : "대표 후보를 찾지 못했습니다. 원인은 확인되지 않았습니다.";
        el("candidate").textContent = `${label} 기하 추정 · 반경 ${plan.radiusKm} km · ${reason}`;
      }
      if (detail.visible) dot(anchor,"white",7,"#183d50").bindTooltip(name,{permanent:true,direction:"top",offset:[0,-8]});
      const fixedResult = drawSamples();
      if (fixed) {
        dot(display(pin),"white",5,"#6a2ead");
        const result = fixedResult ?? alignment(terrainPlan,fixed,time);
        const estimate = mismatch(plan) || (model.matches(sky,pin) ? "구도 일치" : "구도 밖");
        const [symbol,,state] = sampleVerdict(fixed,result);
        el("pinText").textContent = `고정 위치 ${coords(pin)} · ${symbol} ${state} · ${accessAt(evidence,pin,time).text} · ` +
          `기하 추정(해발 ${cameraHeight(plan)}) ${estimate} · ${fixed.height.sourceAt || result.far ? "전경 지형 " : ""}${fixed.trace?.reason ?? fixed.trace?.state ?? "지형 미확인"} · ` +
          `${buildingText(result.buildings,fixed,result)} · 검사 일치 시간대`;
      } else if (pin) {
        dot(display(pin),"white",5,"#6a2ead");
        const hit = model.matches(sky,pin);
        const estimate = mismatch(plan) || (hit ? "현재 구도 일치" : "현재 구도 밖");
        el("pinText").textContent = `고정 위치 ${coords(pin)} · ○ 지형 미검사 · ${accessAt(evidence,pin,time).text} · ` +
          `${compare ? detail.label + (detail.visible ? " · " : " (숨김) · ") : ""}기하 추정(해발 ${cameraHeight(plan)}) · ${estimate} · 일치 시간대`;
      } else {
        el("pinText").textContent = `기하 추정(해발 ${cameraHeight(plan)}) · 고정 위치 없음 · 지도에서 한 곳을 누르면 그 자리의 일치 시간대를 확인합니다.`;
      }
      if (!planetNow.hidden) {
        planetNow.replaceChildren(`전경 기준 · ${planetDirection(body, sky)} · 굴절 제외`);
        if (pin) {
          const observer = fixed?.observer ?? new Astronomy.Observer(...pin, plan.cameraM);
          const position = skyPosition(plan, { observer }, time);
          const basis = fixed?.observer ? "상세 검사" : "기하 추정";
          planetNow.append(document.createElement("br"),
            `고정 위치(${basis}, 해발 ${observer.height.toFixed(1)}\u00a0m) · ${planetDirection(body, position)}`);
        }
      }
      field?.update();
      records.update();
      if (!timer) announce();
    }

    map.on("click",e => {
      const ll = [e.latlng.lat,world(e.latlng.lng)];
      if (!field?.mark(ll)) pick(ll);
    });
    map.on("dragstart",() => follow(false));
    el("edit").onclick = close;
    el("near").onclick = () => { near(); jumpTo("mapBoard"); };
    el("both").onclick = () => { fitAll(); jumpTo("mapBoard"); };
    function fitAll() {
      follow(false);
      const points = [];
      for (const item of valid.filter(r => r.visible)) {
        points.push(display([item.plan.latitude,item.plan.longitude]));
        for (const day of item.days) {
          if (item !== detail && day.plan.date !== plan.date) continue;
          const c = day.rows.find(r => r.label === rows[index()].label)?.c;
          if (c) points.push(display(c.ll));
        }
      }
      if (pin) points.push(display(pin));
      if (points.length<=1) fit(L.latLng(points[0] ?? anchor).toBounds(plan.radiusKm*2000));
      else fit(points);
    }
    el("track").onclick = () => { if (tracking()) follow(false); else near(); };
    el("fixCandidate").onclick = () => {
      if (!here() || field?.mark(here().ll)) return;
      pick(here().ll);
      map.panTo(display(pin), {animate:false});
      revealMap();
    };
    el("unfix").onclick = () => pick(null);
    clock.oninput = () => stopAndGo(index());
    el("previous").onclick = () => stopAndGo(index()-1);
    el("forward").onclick = () => stopAndGo(index()+1);
    el("animate").onclick = () => {
      if (timer) {
        pause();
        announce();
        return;
      }
      el("animate").textContent = "일시정지";
      timer = setInterval(() => {
        draw(index()+1);
        if (index()===rows.length-1) {
          pause();
          announce();
        }
      },1000);
      if (index()===rows.length-1) draw(0);
    };
    function select(result) {
      if (result.button.getAttribute("aria-pressed")==="true") return;
      stopDates();
      field?.reset();
      detail = result;
      ({ days, model, delft } = result);
      plan = days.find(day => day.plan.date === plan.date).plan;
      fixed = undefined;
      pendingCheck = false;
      surfaceRule.checked = demo || fieldShot;
      terrainPlan = { ...plan, ...terrainRule, dateDirection:direction, demSurface:false };
      estimate.setAttribute("aria-pressed",true);
      toggle.setAttribute("aria-expanded",false);
      toggle.textContent = delft ? "델프트 지형·건물 검사" : "후지산 지형·건물 검사";
      areaSelected = false;
      area.clearLayers();
      el("areaTools").hidden = delft;
      el("runSurvey").disabled = false;
      el("runSurvey").textContent = delft ? "구역 검사" : "이 구역 검사";
      toggle.hidden = !delft && plan.foreground==="building";
      Object.assign(form.elements.lat, delft ? {min:51.996,max:52,value:startLat} : {min:-90,max:90,value:35.345});
      Object.assign(form.elements.lon, delft ? {min:4.365,max:4.371,value:startLon} : {min:-180,max:180,value:138.85});
      el("fujiSource").hidden = delft;
      el("fujiData").hidden = delft;
      el("delftSource").hidden = !delft;
      surveyRule();
      form.hidden = true;
      clearSurvey();
      anchor = [plan.latitude,plan.longitude];
      name = plan.foreground==="building" ? "지붕 끝" : plan.source?.startsWith("후지산 ") && plan.manual ? "후지산 선택점" : "산 정상";
      for (const item of results) item.button.setAttribute("aria-pressed",item === result);
      const camera = !demo && (plan.foreground === "building" && settings.roofPin || savedCamera);
      const restore = camera && ["id","latitude","longitude","elevationM","cameraM"]
        .every(key => camera[key] === plan[key]);
      const restoring = !pin && restore;
      pick(restoring ? camera.ll : pin);
      if (restoring) fit([anchor,display(pin)]);
      if (!pin) near();
      if (compare) follow(false);
    }
    const layers = el("layers");
    layers.hidden = !compare;
    el("forecasts").replaceChildren(...(compare ? ["상세 기준"] : []));
    el("key").firstElementChild.textContent = (compare ? "색칠" : "청록 사선") + " · 기하 추정 구역 (지형·건물 미검사)";
    const all = document.createElement("button");
    all.textContent = "전체";
    function updateLayers() {
      all.setAttribute("aria-pressed",valid.every(item => item.visible));
      for (const item of valid) item.layer.setAttribute("aria-pressed",item.visible);
      if (pin && survey?.sites) pick(pin);
      else if (ranges) draw(index());
    }
    all.onclick = () => {
      const visible = !valid.every(item => item.visible);
      for (const item of valid) item.visible = visible;
      updateLayers();
    };
    layers.replaceChildren("지도 표시",all,...valid.map(item => {
      const button = document.createElement("button");
      button.textContent = `${item.label} · ${item.style.line}`;
      button.style.setProperty("--ink",item.style.color);
      button.onclick = () => {
        item.visible = !item.visible;
        updateLayers();
      };
      item.layer = button;
      return button;
    }));
    updateLayers();
    el("forecasts").append(...results.map(result => {
      const button = document.createElement("button");
      button.textContent = result.error ? `${result.label}: ${result.error}` : result.label;
      button.disabled = !result.model;
      button.onclick = () => select(result);
      result.button = button;
      return button;
    }));
    clock.value = start;
    dateSearch(el("dates"), plan.date, search, date => planetDateError(plan.target, date));
    select(valid.find(item => item.plan.id === viewState?.point) ?? first);
    if (viewState) {
      pick(viewState.pin);
      follow(false);
      draw(viewState.minute);
      map.setView(viewState.center, viewState.zoom, {animate:false});
      follow(viewState.follow);
    }
    if (fieldShot) {
      toggle.click();
      useCenter(viewState.pin);
    } else if (demo) {
      toggle.click();
      map.setView(demoCenter, 14, {animate:false});
    }
    window.addEventListener("pagehide", remember);
    refresh();
    el("title").focus({preventScroll:true});
    window.scrollTo(0,0);
  } catch (error) {
    close();
    throw error;
  }
}
