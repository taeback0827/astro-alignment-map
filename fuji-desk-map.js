import { displacement } from "./alignment.mjs";
import { addTerrain } from "./topography.js";
import { fujiBounds, inFuji } from "./fuji-search.js";

const el = id => document.getElementById(id);
const summit = [35.3628, 138.7309];
const regionNames = [
  ["다누키호", 35.344, 138.56], ["가와구치호", 35.516, 138.754],
  ["야마나카호", 35.418, 138.873], ["후지노미야", 35.225, 138.614],
  ["후지산", ...summit],
];

export function deskMap(select, selectShot) {
  const L = globalThis.L;
  const map = L.map("fieldMap", {
    minZoom: 8.5, maxZoom: 17, zoomSnap: .125, zoomControl: false, zoomAnimation: false, fadeAnimation: false,
    scrollWheelZoom: false, maxBounds: [[35.105,138.44],[35.605,139.02]],
    maxBoundsViscosity: 1, attributionControl: false,
  }).setView(summit, 15);
  L.control.attribution({ prefix: false }).addTo(map);
  L.control.scale({ imperial: false, maxWidth: 92 }).addTo(map);
  addTerrain(L, map);
  const labels = L.layerGroup().addTo(map);
  const points = L.layerGroup().addTo(map);
  const results = L.layerGroup().addTo(map);
  const sight = L.layerGroup().addTo(map);
  let beforeSight;
  let origin, target, shots = [], active;
  const ray = el("fieldRay");
  function targetLabel() {
    const element = target?.getElement();
    if (!element) return;
    const {x,y} = map.latLngToContainerPoint(origin);
    const size = map.getSize();
    element.classList.toggle("edge", x < 13 || y < 14 || x > size.x-13 || y > size.y-14);
    element.classList.toggle("flip", x > size.x-100 || (x > size.x/2 && map.getZoom()<12));
  }
  const bounds = L.latLngBounds(fujiBounds.flatMap(([w,s,e,n]) => [[s,w],[n,e]]));
  // 네 구역은 각 경도에서 한 구간으로 이어진다. 내부 접합선은 표시하지 않는다.
  const westEast = [...new Set(fujiBounds.flatMap(([w,,e]) => [w,e]))].sort((a,b) => a-b);
  const north = [], south = [];
  for (let i=1; i<westEast.length; i++) {
    const w = westEast[i-1], e = westEast[i];
    const spans = fujiBounds.filter(([a,,b]) => a < e && w < b);
    const top = Math.max(...spans.map(p => p[3])), bottom = Math.min(...spans.map(p => p[1]));
    north.push([top,w],[top,e]);
    south.unshift([bottom,e],[bottom,w]);
  }
  L.polygon([[[36,137],[36,140],[34,140],[34,137]], [...north,...south]], {
    weight:1.5, dashArray:"5 5", color:"#154935", opacity:.7, fillOpacity:.28,
    fillColor:"#193c30", interactive:false,
  }).addTo(map);
  function drawLabels() {
    labels.clearLayers();
    canvas.classList.toggle("regional", map.getZoom() < 12);
    if (map.getZoom() <= 13) {
      for (const [label, lat, lon] of regionNames) {
        const xy = map.latLngToLayerPoint([lat,lon]);
        if (origin) {
          const point = map.latLngToLayerPoint(origin);
          if (Math.abs(point.y-xy.y)<34 && Math.abs(point.x-xy.x)<120) continue;
        }
        if (shots.some(p => map.latLngToLayerPoint(p.ll).distanceTo(xy)<82)) continue;
        L.marker([lat, lon], { interactive:false, keyboard:false, icon:L.divIcon({
          html:label, className:"regionName", iconSize:[94,24],
        }) }).addTo(labels);
      }
    } else if (!origin || map.latLngToLayerPoint(origin).distanceTo(map.latLngToLayerPoint([35.360738,138.727373])) > 55) {
      L.circleMarker([35.360738,138.727373], {
        radius:4, color:"#fcf8ea", weight:2, fillColor:"#453a27", fillOpacity:1, interactive:false,
      }).addTo(labels).bindTooltip("검봉 3,776 m", {
        direction:"left", offset:[-7,0], permanent:true, className:"peakName",
      });
    }
    el("fieldIn").disabled = map.getZoom() === map.getMaxZoom();
    el("fieldOut").disabled = map.getZoom() === map.getMinZoom();
  }
  function overview() {
    const bar = el("fieldAll").parentElement;
    const coord = el("fieldCoord");
    const height = map.getSize().y;
    // 좁은 화면과 확대 글자에서도 남북 끝 전경을 조작부 사이에 둔다.
    const tools = coord.parentElement;
    const bottom = height - tools.offsetTop - tools.offsetHeight + coord.offsetHeight;
    const labelHeight = target?.getElement()?.querySelector("span").offsetHeight || 28;
    const margin = Math.max(bar.offsetTop + bar.offsetHeight + labelHeight/2 + 5, bottom + 5);
    map.fitBounds(bounds, { padding:[32, Math.min(height*.34, margin)], maxZoom:12, animate:false });
  }
  function center() {
    if (origin) map.setView(origin, map.getSize().x < 500 ? 15 : 16, { animate: false });
    else map.setView(summit, 15, { animate: false });
  }
  function fitBlock() {
    const bar = el("fieldAll").parentElement, tools = el("fieldCoord").parentElement;
    const h = map.getSize().y;
    const inset = map.getSize().x - el("fieldIn").parentElement.offsetLeft + 22;
    map.fitBounds([origin,beforeSight.from], {
      paddingTopLeft:[inset, Math.min(h*.38, bar.offsetTop+bar.offsetHeight+24)],
      paddingBottomRight:[inset, Math.min(h*.38,h-tools.offsetTop+20)],
      maxZoom:16, animate:false,
    });
  }
  // 가림 설명은 후보와 다른 레이어에 그려 번호·시각 선택과 분리한다.
  function showBlock(example) {
    sight.clearLayers();
    if (!example || !origin) {
      if (!beforeSight) return;
      canvas.classList.remove("explaining");
      el("fieldPeak").hidden = false;
      el("optionsTitle").textContent = "전경 찍기";
      el("pickHelp").textContent = "능선이나 사면을 누르세요";
      map.setView(beforeSight.center,beforeSight.zoom,{animate:false});
      beforeSight = undefined;
      return;
    }
    canvas.classList.add("explaining");
    el("fieldPeak").hidden = true;
    el("optionsTitle").textContent = "가림 예시";
    el("pickHelp").innerHTML = "<span>검사점</span> <span>가린 곳</span>";
    beforeSight = {center:map.getCenter(),zoom:map.getZoom(),from:example.from};
    fitBlock();
    const line = [example.from,example.at,origin];
    L.polyline(line,{color:"#fff8e9",weight:5,interactive:false}).addTo(sight);
    L.polyline(line,{color:"#612e0b",weight:2.5,dashArray:"6 5",interactive:false}).addTo(sight);
    for (const [ll,className] of [[example.from,"sightCamera"],[example.at,"sightBlock"]]) {
      L.marker(ll,{interactive:false,keyboard:false,zIndexOffset:800,
        icon:L.divIcon({className,iconSize:[14,14]})}).addTo(sight);
    }
  }
  // 확대 글자에서 지도 안에 있는 전경도 상단 버튼이나 하단 안내에 가릴 수 있다.
  function underControls(point) {
    const bar = el("fieldAll").parentElement, tools = el("fieldCoord").parentElement;
    const y = map.latLngToContainerPoint(point).y;
    return y < bar.offsetTop + bar.offsetHeight + 24 || y > tools.offsetTop - 24;
  }
  function showTarget(p, move = false, pending = false) {
    points.clearLayers();
    target = null;
    origin = p && inFuji(p.latitude, p.longitude) ? [p.latitude, p.longitude] : null;
    drawLabels();
    if (!origin) return;
    target = L.marker(origin, { interactive:false, keyboard:false, zIndexOffset:900, icon:L.divIcon({
      className: "fieldTarget" + (pending ? " pending" : ""), iconSize:[28,28],
      html:'<i></i><span>' + (pending ? '확인 중' : '전경') + '</span>',
    }) }).addTo(points);
    if (move && (!map.getBounds().pad(-.22).contains(origin) || map.getZoom()<13 || underControls(origin))) center();
    targetLabel();
  }
  function drawShots() {
    results.clearLayers();
    if (!shots.length) return;
    const chosen = shots[active];
    L.polyline([chosen.ll, origin], { color:"#f9ffed", weight:5, interactive:false, opacity:.85 }).addTo(results);
    L.polyline([chosen.ll, origin], { color:"#15563e", weight:2.5, interactive:false }).addTo(results);
    const shown = [];
    const indexes = [active, ...shots.map((_,i) => i).filter(i => i !== active)];
    for (const index of indexes) {
      const { ll, label } = shots[index];
      const xy = map.latLngToLayerPoint(ll);
      const compact = shown.some(p => Math.abs(p.x-xy.x)<82 && Math.abs(p.y-xy.y)<51);
      if (!compact) shown.push(xy);
      const marker = L.marker(ll, {
        title: "촬영지 " + (index+1) + " · " + label, zIndexOffset: index===active ? 1000 : compact ? 0 : 500,
        keyboard: !compact, icon:L.divIcon({ iconSize:[24,24],
          className:"fieldSite" + (index===active ? " focus" : "") + (compact ? " compact" : ""),
          html:'<b>' + (index+1) + '</b>' + (compact ? "" : '<span>' + label + '</span>'),
        }),
      }).addTo(results);
      marker.on("click", () => selectShot(index));
      marker.getElement().setAttribute("aria-label", marker.options.title);
    }
  }
  function showShots(next, index, fit = true) {
    shots = next;
    active = index;
    drawLabels();
    el("fieldPeak").hidden = !!shots.length;
    ray.hidden = !shots.length;
    if (shots.length) {
      const { bearing, metres } = displacement(shots[index].ll, origin);
      ray.querySelector("svg").style.transform = "rotate(" + bearing + "deg)";
      ray.querySelector("span").textContent = "전경 " + (metres < 1000 ?
        Math.round(metres) + " m" : (metres/1000).toFixed(1) + " km");
      el("fieldInput").hidden = true;
      el("fieldCoord").setAttribute("aria-expanded","false");
    }
    if (next.length && fit) {
      // 결과 영역으로 줄어든 실제 지도 크기에서 모든 후보를 담는다.
      map.invalidateSize({ animate:false, pan:true });
      const pad = Math.min(64, map.getSize().y * .2, map.getSize().x * .17);
      const positions = next.map(p => p.ll);
      if (fit === "all") positions.push(origin);
      map.fitBounds(positions, {
        paddingTopLeft:[pad,pad+33], paddingBottomRight:[pad, pad], maxZoom:15, animate:false,
      });
    } else if (next.length && !map.getBounds().pad(-.08).contains(next[index].ll)) {
      map.panTo(next[index].ll, {animate:false});
    }
    drawShots();
    el("pickHelp").hidden = next.length > 0;
    el("optionsTitle").textContent = next.length ? "촬영지 " + next.length + "곳" : "전경 찍기";
  }
  function pick(latlng) {
    const {lat, lng} = latlng;
    select(+lat.toFixed(8), +lng.toFixed(8), !!shots.length);
  }
  map.on("click", e => pick(e.latlng));
  map.on("moveend resize", targetLabel);
  map.on("zoomend", () => { drawLabels(); drawShots(); });
  const canvas = el("fieldMap");
  canvas.addEventListener("keydown", e => {
    if (e.target === canvas && ["Enter"," "].includes(e.key)) {
      e.preventDefault();
      pick(map.getCenter());
    }
  });
  canvas.addEventListener("focus", () => map.scrollWheelZoom.enable());
  canvas.addEventListener("blur", () => map.scrollWheelZoom.disable());
  el("fieldPeak").onclick = () => map.setView(summit, 16, { animate:false });
  el("fieldAll").onclick = () => shots.length ? showShots(shots,active,"all") : overview();
  ray.onclick = () => {
    if (shots[active]) map.fitBounds([origin,shots[active].ll], {
      paddingTopLeft:[52,88], paddingBottomRight:[52,85], maxZoom:16, animate:false,
    });
  };
  el("fieldLocate").onclick = center;
  el("inspectShot").onclick = () => {
    if (shots[active]) map.setView(shots[active].ll, 15, {animate:false});
  };
  el("fieldIn").onclick = () => map.zoomIn();
  el("fieldOut").onclick = () => map.zoomOut();
  new ResizeObserver(() => {
    if (!canvas.clientWidth) return;
    const next = shots[active]?.ll ?? origin;
    const keep = next && map.getBounds().contains(next);
    map.invalidateSize({animate:false, pan:true});
    if (beforeSight) return fitBlock();
    if (keep && (!map.getBounds().pad(shots.length ? -.04 : -.25).contains(next) ||
        (!shots.length && underControls(next)))) map.panTo(next,{animate:false});
  }).observe(canvas);
  drawLabels();
  return { showTarget, showShots, showBlock, center };
}
