import { hasPointTiles, readFujiPoint } from "./fuji-point.js";
import { inFuji } from "./fuji-search.js";
import { addTerrain } from "./topography.js";
const el = id => document.getElementById(id);
const valid = ([lat, lon]) => Number.isFinite(lat) && Math.abs(lat) <= 90
  && Number.isFinite(lon) && Math.abs(lon) <= 180;
const coordinates = pair => pair.map(value => value.toFixed(6)).join(", ");

function parseCoordinates(text) {
  if (!/^[\d\s.,+°−-]+$/.test(text)) return null;
  const parts = text.replaceAll("−", "-").replaceAll("°", "").trim().split(/\s*,\s*|\s+/);
  if (parts.length !== 2 || parts.some(part => !part)) return [];
  const [a, b] = parts.map(Number);
  return (a === b ? [[a, b]] : [[a, b], [b, a]]).filter(valid);
}

async function searchPlaces(text, signal) {
  const response = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=5`, { signal });
  if (!response.ok) throw new Error(`Photon: ${response.status}`);
  const { features } = await response.json();
  return features.flatMap(({ geometry, properties }) => {
    const [lon, lat] = geometry?.coordinates ?? [];
    if (!valid([lat, lon]) || !properties) return [];
    const { country, state, city, district, name, osm_key, osm_value } = properties;
    const region = [country, state, city, district].filter(Boolean).join(" ");
    const kind = osm_value === "peak" ? "산 정상" : osm_value === "volcano" ? "화산"
      : osm_key === "building" ? "건물" : osm_value || osm_key || "종류 미확인";
    return [{ pair: [lat, lon], label: `${name || text} · ${region || "지역 미확인"} · ${kind}` }];
  });
}

export function placePicker(current, apply, getPack) {
  const dialog = el("placeDialog");
  const query = el("placeQuery");
  const results = el("placeResults");
  const status = el("placeStatus");
  const height = el("placeHeight");
  const confirm = el("applyPlace");
  let map, pins, request, picked, marker, elevation;
  const kind = el("placeKind");

  function clear() {
    request?.abort();
    pins.clearLayers();
    results.replaceChildren();
    picked = null;
    confirm.disabled = true;
    height.value = "";
    el("placeReference").textContent = "";
    el("placePicked").textContent = "";
    status.textContent = "지도에서 정상이나 지붕 끝을 직접 눌러도 됩니다.";
  }

  function pick(pair) {
    request?.abort();
    if (marker) pins.removeLayer(marker);
    marker = L.circleMarker(pair, { color: "#00645e", fillOpacity: 1, radius: 7,
      interactive: false }).addTo(pins);
    picked = pair;
    elevation = null;
    height.value = "";
    confirm.disabled = false;
    status.textContent = "지도를 눌러 위치를 조정한 뒤 해발을 입력하세요.";
    showHeight();
    const pack = getPack?.();
    if (kind.value === "mountain" && inFuji(...pair) && (pack || hasPointTiles())) {
      const req = request = new AbortController();
      status.textContent = "후지산 표고를 확인하고 있습니다.";
      readFujiPoint(...pair,pack,req.signal).then(point => {
        if (req.signal.aborted) return;
        elevation = point;
        height.value = point.elevationM;
        showHeight();
        status.textContent = point.source + " 표고를 채웠습니다. 필요한 경우 직접 수정하세요.";
      }).catch(error => {
        if (!req.signal.aborted) status.textContent = error.message + " 해발을 직접 입력할 수 있습니다.";
      });
    }
  }

  kind.onchange = () => { if (picked) pick(picked); };
  height.oninput = () => {
    request?.abort();
    elevation = null;
    if (picked) status.textContent = "직접 입력한 해발을 사용합니다.";
    showHeight();
  };

  function showHeight() {
    el("placePicked").textContent = picked
      ? `선택 지점 · ${coordinates(picked)} · 해발 ${height.validity.valid ? `${height.value} m` : "미확인"}`
      : "";
  }

  function preview(pair, label) {
    pins.clearLayers();
    picked = null;
    height.value = "";
    map.setView(pair, 17, { animate: false });
    if (!label) {
      el("placeReference").textContent = "붙여 넣은 좌표를 위도, 경도 순으로 표시합니다.";
      pick(pair);
      return;
    }
    confirm.disabled = true;
    el("placePicked").textContent = "";
    el("placeReference").textContent = `대표 위치 · ${label} · ${coordinates(pair)} · 해발 미확인`;
    L.circleMarker(pair, { radius: 12, color: "#b65a00", interactive: false }).addTo(pins);
    status.textContent = "주황색 원은 대표 위치입니다. 실제 정상이나 지붕 끝을 누르세요.";
  }

  function dispose() {
    request?.abort();
    map?.remove();
    map = undefined;
  }
  el("findPlace").onclick = () => {
    dispose();
    const point = current();
    el("placeKind").value = point.foreground;
    query.value = "";
    dialog.showModal();
    map = L.map("placeMap").setView([point.latitude, point.longitude], 15);
    addTerrain(L, map);
    map.getPane("contours").style.zIndex = "210";
    pins = L.layerGroup().addTo(map);
    clear();
    el("placeTiles").textContent = "";
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      maxZoom: 19,
    }).on("tileerror", () => {
      el("placeTiles").textContent = "배경 지도를 불러오지 못했습니다. 좌표와 지도 지정을 사용할 수 있습니다.";
    }).addTo(map);
    map.on("click", ({ latlng }) => {
      const { lat, lng } = latlng.wrap();
      pick([lat, lng]);
    });
    el("placeMap").onkeydown = event => {
      if (event.target !== event.currentTarget || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      const { lat, lng } = map.getCenter().wrap();
      pick([lat, lng]);
    };
  };
  dialog.onclose = () => {
    if (!dialog.open) dispose();
  };
  el("cancelPlace").onclick = () => dialog.close();
  confirm.onclick = () => {
    if (!picked || !height.reportValidity()) return;
    const [latitude, longitude] = picked;
    apply(elevation ?? { latitude, longitude, elevationM: height.valueAsNumber, foreground: kind.value });
    dialog.close();
  };
  query.oninput = clear;
  el("placeSearch").onsubmit = async event => {
    event.preventDefault();
    clear();
    const text = query.value.trim();
    if (!text) return;
    const pairs = parseCoordinates(text);
    let choices;
    if (pairs) {
      if (pairs.length === 1) return preview(pairs[0]);
      status.textContent = pairs.length ? "위도, 경도 순서로 쓴 두 위치 중 하나를 고르세요."
        : "위도 ±90°, 경도 ±180° 범위의 숫자 두 개를 입력하세요.";
      choices = pairs.map(pair => ({ pair }));
    } else {
      status.textContent = "이름을 찾는 중…";
      request = new AbortController();
      const { signal } = request;
      try {
        choices = await searchPlaces(text, AbortSignal.any([signal, AbortSignal.timeout(10000)]));
      } catch {
        if (!signal.aborted) status.textContent = "검색 실패 · 좌표를 입력하거나 지도를 누르세요.";
        return;
      }
      if (signal.aborted) return;
      status.textContent = choices.length ? "지역과 종류를 확인하고 대표 위치를 고르세요."
        : "검색 결과가 없습니다. 좌표를 입력하거나 지도를 누르세요.";
    }
    for (const { pair, label } of choices) {
      const button = document.createElement("button");
      button.textContent = `${label || "위도, 경도"} · ${coordinates(pair)}`;
      button.onclick = () => preview(pair, label);
      results.append(button);
    }
  };
}
