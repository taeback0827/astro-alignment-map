const slider = document.querySelector("#minute");
const button = document.querySelector("button");
const time = document.querySelector("output");
const status = document.querySelector("#status");
const area = document.querySelector("#area");

async function loadMap() {
  const response = await fetch("examples/lakeside.json");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { bounds, shoreline, walkway, places, frames, stepMinutes } = await response.json();
  const [left, bottom, right, top] = bounds;
  const width = right - left;
  const height = top - bottom;
  const point = ([x, y]) => `${x - left},${top - y}`;
  const points = (line) => line.map(point).join(" ");

  document.querySelector("#map").setAttribute("viewBox", `0 0 ${width} ${height}`);
  document.querySelector("#shore").setAttribute("points", points(shoreline));
  const lake = document.querySelector("#lake");
  lake.setAttribute("points", `${points(shoreline)} ${width},${height} 0,${height}`);
  document.querySelector("#walk").setAttribute("points", points(walkway));
  document.querySelector("#segment").setAttribute("points", points(walkway));
  const deck = places.find((place) => place.id === "deck");
  document.querySelector("#deck").setAttribute("transform", `translate(${point(deck.xy)})`);

  const sites = document.querySelector("#sites");
  const candidates = document.querySelector("#candidates");
  const excluded = document.querySelector("#excluded");
  const pathInfo = document.querySelector("#path-info");
  const segment = document.querySelector("#segment");
  // 화면에 연결된 다각형으로 판정하고 첫 렌더링에서 선택 시각을 그린다.
  const minutes = new Map();
  for (const frame of frames) {
    area.setAttribute("points", points(frame.ring));
    const inside = places.filter(({ xy: [x, y] }) =>
      area.isPointInFill(new DOMPoint(x - left, top - y)));
    minutes.set(Number(frame.time.split(":")[1]), inside);
  }

  // 누락된 시각을 건너뛰거나 한 시각만 보고 지속 시간을 추정하지 않는다.
  function duration(place, minute) {
    let start = minute;
    let end = minute;
    while (minutes.get(start - stepMinutes)?.includes(place)) start -= stepMinutes;
    while (minutes.get(end + stepMinutes)?.includes(place)) end += stepMinutes;
    if (start === end ||
        (start > slider.min && !minutes.has(start - stepMinutes)) ||
        (end < slider.max && !minutes.has(end + stepMinutes))) return null;
    return end - start;
  }

  let selectedSite;
  function selectSite(site) {
    selectedSite = site;
    for (const item of document.querySelectorAll("#path-info, #candidates button")) {
      item.setAttribute("aria-pressed", String(item.value === site));
    }
    for (const marker of sites.querySelectorAll("circle")) {
      marker.classList.toggle("selected", marker.dataset.site === site);
    }
    segment.setAttribute("stroke-width", site === "walkway" ? 18 : 12);
  }
  pathInfo.value = "walkway";
  pathInfo.onclick = segment.onclick = () => selectSite("walkway");
  document.querySelector("#deck").onclick = () => {
    if (minutes.get(slider.valueAsNumber)?.includes(deck)) selectSite(deck.id);
  };

  function showSites(minute) {
    sites.replaceChildren();
    candidates.replaceChildren();
    excluded.replaceChildren();
    pathInfo.hidden = !segment.getAttribute("points") || !area.points.length;
    const ranked = [];
    for (const place of minutes.get(minute) ?? []) {
      const { name, xy: [x, y], access, nightAccess, surface, evidence } = place;
      const position = new DOMPoint(x - left, top - y);
      const closed = access === "prohibited" || nightAccess === "prohibited";
      const water = surface === "water" || lake.isPointInFill(position);
      if (closed || water || surface === "building") {
        const reason = closed ? "출입 금지" : water ? "수면" : "건물 내부";
        const row = document.createElement("div");
        row.textContent = `${name} · 추천 제외: ${reason}`;
        excluded.append(row);
        const mark = document.createElementNS(area.namespaceURI, "text");
        mark.setAttribute("transform", `translate(${point(place.xy)})`);
        mark.setAttribute("fill", "#943e20");
        mark.textContent = `× ${name}`;
        sites.append(mark);
        continue;
      }
      ranked.push({ place, known: Boolean(access === "mapped" && evidence), span: duration(place, minute) });
    }
    ranked.sort((a, b) => b.known - a.known ||
      (b.span ?? -1) - (a.span ?? -1) ||
      (b.place.widthMeters ?? -1) - (a.place.widthMeters ?? -1));

    for (const { place, known, span } of ranked) {
      const { id, name, evidence, nightAccess, widthMeters } = place;
      const marker = document.createElementNS(area.namespaceURI, "circle");
      marker.dataset.site = id;
      marker.setAttribute("transform", `translate(${point(place.xy)})`);
      marker.setAttribute("r", 22);
      marker.setAttribute("fill", place === deck ? "none" : "white");
      marker.setAttribute("stroke", "#007d75");
      marker.setAttribute("stroke-width", 4);
      sites.append(marker);
      if (place !== deck) {
        const label = document.createElementNS(area.namespaceURI, "text");
        label.setAttribute("transform", `translate(${point(place.xy)})`);
        label.setAttribute("y", -34);
        label.textContent = name;
        sites.append(label);
      }

      const row = document.createElement("li");
      const choice = document.createElement("button");
      choice.value = id;
      const title = document.createElement("strong");
      title.textContent = name;
      const detail = document.createElement("small");
      const night = nightAccess === "open" ? "야간 개방" : "야간 개방 미확인";
      const length = span === null ? "미확인" : `${span}분`;
      const width = widthMeters == null ? "미확인" : `${widthMeters} m`;
      detail.textContent = `${night} · 구도 유지 ${length} · 설 수 있는 폭 ${width}`;
      choice.append(title, known ? `접근 근거: ${evidence}` : "접근 미확인", detail);
      choice.onclick = marker.onclick = () => selectSite(id);
      row.append(choice);
      candidates.append(row);
    }
    if (selectedSite !== "walkway" || pathInfo.hidden) {
      if (!ranked.some(({ place }) => place.id === selectedSite)) selectedSite = ranked[0]?.place.id;
    }
    selectSite(selectedSite);
    if (!ranked.length) candidates.textContent = `지점 ${area.points.length ? "추천 없음" : status.textContent}`;
  }

  let timer;
  function pause() {
    clearInterval(timer);
    timer = undefined;
    button.textContent = "재생";
  }

  function showMinute() {
    const selected = `20:${slider.value}`;
    const frame = frames.find(({ time }) => time === selected);
    const ring = frame?.ring ?? [];
    time.value = selected;
    slider.setAttribute("aria-valuetext", selected);
    area.setAttribute("points", points(ring));
    status.classList.toggle("active", ring.length > 0);
    status.textContent = !frame ? "미계산" : ring.length ? "후보 범위" : "후보 없음";
    showSites(slider.valueAsNumber);
    if (slider.value === slider.max) pause();
  }

  slider.addEventListener("input", showMinute);
  button.addEventListener("click", () => {
    if (timer !== undefined) return pause();
    if (slider.value === slider.max) {
      slider.value = slider.min;
      showMinute();
    }
    button.textContent = "일시정지";
    timer = setInterval(() => {
      slider.stepUp();
      showMinute();
    }, 1000);
  });
  showMinute();
  slider.disabled = false;
  button.disabled = false;
}

loadMap().catch((error) => {
  status.textContent = "가상 자료를 불러오지 못했습니다.";
  console.error(error);
});
