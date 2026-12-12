const slider = document.querySelector("#minute");
const button = document.querySelector("#play");
const time = document.querySelector("output");
const status = document.querySelector("#status");
const area = document.querySelector("#area");
const map = document.querySelector("#map");
const pin = document.querySelector("#pin");
const clear = document.querySelector("#clear");
const availability = document.querySelector("#availability");
const windows = document.querySelector("#windows");

// 닫힌 다각형의 경계에 있거나 오른쪽으로 뻗은 반직선이 변을 홀수 번 지나면 포함한다.
function contains(ring, [x, y]) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    const cross = (x - ax) * (by - ay) - (y - ay) * (bx - ax);
    if (cross === 0 && (x - ax) * (x - bx) <= 0 && (y - ay) * (y - by) <= 0) return true;
    if ((ay > y) !== (by > y) && (cross < 0) === (by > ay)) inside = !inside;
  }
  return inside;
}

function shootingWindows(frames, xy) {
  const ranges = [];
  let range;
  for (let minute = Number(slider.min); minute <= Number(slider.max); minute++) {
    const frame = frames.get(`20:${minute}`);
    if (!frame || !contains(frame.ring, xy)) {
      range = undefined;
      continue;
    }
    const xs = frame.ring.map(([x]) => x);
    const distance = Math.abs(xy[0] - (Math.min(...xs) + Math.max(...xs)) / 2);
    if (!range) {
      range = { start: minute, best: minute, distance };
      ranges.push(range);
    }
    range.end = minute;
    if (distance < range.distance) {
      range.best = minute;
      range.distance = distance;
    }
  }
  return ranges;
}

async function loadMap() {
  const response = await fetch("examples/lakeside.json");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { bounds, shoreline, walkway, places, frames: samples } = await response.json();
  const frames = new Map(samples.map((frame) => [frame.time, frame]));
  const [left, bottom, right, top] = bounds;
  const width = right - left;
  const height = top - bottom;
  const point = ([x, y]) => `${x - left},${top - y}`;
  const points = (line) => line.map(point).join(" ");

  map.setAttribute("viewBox", `0 0 ${width} ${height}`);
  document.querySelector("#shore").setAttribute("points", points(shoreline));
  document.querySelector("#lake").setAttribute("points", `${points(shoreline)} ${width},${height} 0,${height}`);
  document.querySelector("#walk").setAttribute("points", points(walkway));
  document.querySelector("#segment").setAttribute("points", points(walkway));
  const markers = document.querySelector("#places");
  for (const { name, xy } of places) {
    const marker = document.createElementNS(map.namespaceURI, "g");
    marker.setAttribute("transform", `translate(${point(xy)})`);
    marker.setAttribute("tabindex", "0");
    marker.setAttribute("role", "button");
    const dot = document.createElementNS(map.namespaceURI, "circle");
    dot.setAttribute("r", "10");
    dot.setAttribute("fill", "#183a40");
    const label = document.createElementNS(map.namespaceURI, "text");
    label.setAttribute("y", "-25");
    label.textContent = name;
    marker.append(dot, label);
    markers.append(marker);
    marker.addEventListener("click", (event) => {
      event.stopPropagation();
      select(xy, name);
    });
    marker.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select(xy, name);
      }
    });
  }

  let timer;
  function pause() {
    clearInterval(timer);
    timer = undefined;
    button.textContent = "재생";
  }

  let ranges = [];
  function jump(minute) {
    pause();
    slider.value = minute;
    showMinute();
  }

  function select(xy, name) {
    clear.disabled = !xy;
    pin.setAttribute("visibility", xy ? "visible" : "hidden");
    if (xy) pin.setAttribute("transform", `translate(${point(xy)})`);
    document.querySelector("#location").textContent = xy
      ? `${name ?? "고정 위치"} · ${xy[0]}, ${xy[1]} m`
      : "지도를 눌러 위치를 고정하세요.";
    ranges = xy ? shootingWindows(frames, xy) : [];
    windows.replaceChildren();
    for (const { start, best, end } of ranges) {
      const row = document.createElement("button");
      row.innerHTML = `<span>시작 20:${start}</span><strong>최적 20:${best}</strong><span>종료 20:${end}</span>`;
      row.addEventListener("click", () => jump(best));
      windows.append(row);
    }
    showMinute();
  }

  map.addEventListener("click", (event) => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(map.getScreenCTM().inverse());
    select([Math.round(left + x), Math.round(top - y)]);
  });
  clear.addEventListener("click", () => select(null));

  function showMinute() {
    const selected = `20:${slider.value}`;
    const frame = frames.get(selected);
    const ring = frame?.ring ?? [];
    time.value = selected;
    slider.setAttribute("aria-valuetext", selected);
    area.setAttribute("points", points(ring));
    status.classList.toggle("active", ring.length > 0);
    status.textContent = !frame ? "미계산" : ring.length ? "후보 범위" : "후보 없음";
    const minute = slider.valueAsNumber;
    const current = ranges.some(({ start, end }) => start <= minute && minute <= end);
    availability.replaceChildren();
    if (!clear.disabled) {
      availability.textContent = !frame ? "현재 미계산" : current ? "현재 촬영 가능" : "현재 후보 없음";
    }
    if (clear.disabled ? !ring.length : !current) {
      let next = ranges.find(({ start }) => start > minute)?.start;
      if (clear.disabled) {
        for (let i = minute + 1; i <= Number(slider.max); i++) {
          if (frames.get(`20:${i}`)?.ring.length) {
            next = i;
            break;
          }
        }
      }
      if (next) {
        const link = document.createElement("button");
        link.textContent = `다음 가능 시각 20:${next}`;
        link.addEventListener("click", () => jump(next));
        availability.append(link);
      }
    }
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
  const deck = places.find((place) => place.id === "deck");
  select(deck.xy, deck.name);
  slider.disabled = false;
  button.disabled = false;
}

loadMap().catch((error) => {
  status.textContent = "가상 자료를 불러오지 못했습니다.";
  console.error(error);
});
