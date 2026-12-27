const sources = {
  A: { type: "roof", info: "자체 제작 모의 자료 v1 · MIT · LoD2 상당 지붕 면 · 가상 지면 기준 m" },
  B: { type: "outline", info: "자체 제작 모의 자료 v1 · MIT · LoD0 외곽선 · 높이 기준 없음" },
  C: { info: "모의 구역 · 제공 자료 없음", status: "미지원" },
  amsterdam: {
    type: "roof",
    info: "© 3DBAG by tudelft3d and 3DGI · AHN5 2023 · CC BY 4.0 · RD/NAP · LoD2.2 지붕 면 발췌 (1동)",
    link: "https://api.3dbag.nl/collections/pand/items/NL.IMBAG.Pand.0363100012177906",
  },
  delft: {
    info: "© 3DBAG by tudelft3d and 3DGI · AHN5 2023 · CC BY 4.0 · NAP · LoD2.2 및 LoD0 발췌",
    link: "examples/README.md#델프트-실지도",
    status: "기본 포함 · 건물 지붕 끝 예제에서 확인하세요. 외곽선만 남긴 두 동은 높이 미확인입니다.",
  },
  tokyo: {
    info: "국토교통성 PLATEAU 2023년도 · PLATEAU 이용 조건 §3 · CityGML 표고(EPSG:6697) · LoD1/2",
    link: "https://www.geospatial.jp/ckan/dataset/plateau-13101-chiyoda-ku-2023",
    status: "미지원 · 건물별 지붕 면과 좌표 기준 검증 전입니다.",
  },
  korea: {
    info: "국토교통부 GIS건물통합정보 WMS/WFS · 공공누리 제1유형 · 개별 판본·높이 기준·LoD 미확인",
    link: "https://www.data.go.kr/data/15123970/openapi.do",
    status: "미지원 · 건물대장 속성만으로 지붕 형상을 확정할 수 없습니다.",
  },
};
const limit = 65536;
const keys = { A: "buildingRegion:A", B: "buildingRegion:B", amsterdam: "buildingRegion:amsterdam" };
const select = document.querySelector("#buildingRegion");
const get = document.querySelector("#getBuilding");
const remove = document.querySelector("#removeBuilding");
const status = document.querySelector("#buildingStatus");
const usage = document.querySelector("#buildingUsage");
const source = document.querySelector("#buildingSource");
const preview = document.querySelector("#buildingPreview");
let pending;

function describe(id, raw, draw = false) {
  if (raw.length > limit) throw new Error("자료 크기 초과");
  const { region, version, type, rings } = JSON.parse(raw);
  const dimensions = sources[id].type === "roof" ? 3 : 2;
  if (region !== id || version !== 1 || type !== sources[id].type ||
      !Array.isArray(rings) || !rings.length || !rings.every(ring =>
        Array.isArray(ring) && ring.length >= 3 && ring.every(point =>
          Array.isArray(point) && point.length === dimensions && point.every(Number.isFinite)) &&
        Math.abs(ring.reduce((area, [x, y], i) => {
          const [u, v] = ring[(i + 1) % ring.length];
          return area + x * v - u * y;
        }, 0)) > 0)) {
    throw new Error("구역 또는 형상 불일치");
  }
  const points = rings.flat();
  const extent = axis => {
    const values = points.map(p => p[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [west, east] = extent(0), [south, north] = extent(1);
  if (east <= west || north <= south) throw new Error("형상 범위 오류");
  if (draw) {
    const svg = preview.querySelector("svg");
    const scale = Math.min(304 / (east - west), 164 / (north - south));
    svg.replaceChildren();
    for (const ring of rings) {
      const shape = document.createElementNS(svg.namespaceURI, "polygon");
      shape.setAttribute("points", ring.map(([x, y]) =>
        `${160 + (x - (west + east) / 2) * scale},${90 - (y - (south + north) / 2) * scale}`).join(" "));
      shape.setAttribute("fill", dimensions === 2 ? "none" : "#81cfc0");
      shape.setAttribute("stroke", "#145751");
      svg.append(shape);
    }
    preview.hidden = false;
  }
  if (dimensions === 2) return "높이 미확인 · 외곽선만 있음 · 처마와 첨탑 미확인";
  const [low, high] = extent(2);
  const datum = id === "amsterdam" ? "NAP" : "지면 위";
  return `정밀 형상 · 지붕 면 ${rings.length}개 · ${datum} ${low}–${high} m · 첨탑 미확인`;
}

function size(raw) {
  return new TextEncoder().encode(raw ?? "").length;
}

function used(skip) {
  return Object.entries(keys).reduce((sum, [id, key]) =>
    sum + (id === skip ? 0 : size(localStorage.getItem(key))), 0);
}

function refresh(message) {
  pending?.abort();
  pending = null;
  const id = select.value, item = sources[id];
  preview.hidden = true;
  source.textContent = item.info;
  if (item.link) {
    const link = document.createElement("a");
    link.href = item.link;
    link.textContent = "출처 보기";
    source.append(" · ", link);
  }
  get.disabled = !item.type;
  remove.disabled = true;
  status.textContent = item.status ?? "기기에 저장된 자료 없음";
  try {
    const raw = item.type ? localStorage.getItem(keys[id]) : null;
    remove.disabled = raw === null;
    usage.textContent = `건물 자료 ${used()} / ${limit} B · 선택 구역 ${size(raw)} B (저장한 JSON 기준)`;
    if (raw !== null) {
      try { status.textContent = "기기에 저장됨 · " + describe(id, raw, true); }
      catch { status.textContent = "판본·형상 확인 실패 · 다시 불러오세요."; }
    }
  } catch {
    usage.textContent = "기기 저장소 접근 불가";
  }
  if (message) status.textContent = message;
}

get.onclick = async () => {
  const id = select.value;
  if (!sources[id]?.type || pending) return;
  const request = new AbortController();
  pending = request;
  get.disabled = remove.disabled = true;
  status.textContent = "선택 구역 확인 중…";
  let description, raw;
  try {
    const response = await fetch(`./examples/building-${id}.json`, {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]), cache: "no-store",
    });
    if (!response.ok) throw new Error("자료 누락");
    raw = await response.text();
    if (size(raw) > limit) return pending === request && refresh("저장 한도 초과");
    description = describe(id, raw);
  } catch {
    if (pending === request) refresh("자료 수신 또는 판본·형상 확인 실패 · 다시 시도하세요.");
    return;
  }
  if (pending !== request) return;
  try {
    if (used(id) + size(raw) > limit) return refresh(description + " · 저장 한도 초과");
    localStorage.setItem(keys[id], raw);
    refresh();
  } catch {
    refresh(description + " · 기기 저장 실패");
  }
};
remove.onclick = () => {
  const id = select.value;
  if (!sources[id]?.type || pending) return;
  try {
    localStorage.removeItem(keys[id]);
    refresh("선택 구역 삭제 완료 · 촬영 계획은 유지됩니다.");
  } catch { refresh("구역 삭제 실패"); }
};
select.onchange = () => refresh();
window.addEventListener("storage", event => {
  if (!pending && (!event.key || Object.values(keys).includes(event.key))) refresh();
});
refresh();
