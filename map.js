const slider = document.querySelector("#minute");
const button = document.querySelector("button");
const time = document.querySelector("output");
const status = document.querySelector("#status");
const area = document.querySelector("#area");

async function loadMap() {
  const response = await fetch("examples/lakeside.json");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { bounds, shoreline, walkway, places, frames } = await response.json();
  const [left, bottom, right, top] = bounds;
  const width = right - left;
  const height = top - bottom;
  const point = ([x, y]) => `${x - left},${top - y}`;
  const points = (line) => line.map(point).join(" ");

  document.querySelector("#map").setAttribute("viewBox", `0 0 ${width} ${height}`);
  document.querySelector("#shore").setAttribute("points", points(shoreline));
  document.querySelector("#lake").setAttribute("points", `${points(shoreline)} ${width},${height} 0,${height}`);
  document.querySelector("#walk").setAttribute("points", points(walkway));
  document.querySelector("#segment").setAttribute("points", points(walkway));
  const deck = places.find((place) => place.id === "deck");
  document.querySelector("#deck").setAttribute("transform", `translate(${point(deck.xy)})`);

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
