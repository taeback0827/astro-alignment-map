import { rangesBetween } from "./timeline.js";

export function comparison(slider, pause, label, equipment, edit) {
  const bar = document.createElement("div");
  bar.id = "compare";
  bar.innerHTML = `
    <button id="add-site" disabled>고정 위치 추가</button>
    <button id="open-compare" disabled>눈높이 비교</button>
    <div id="saved-sites" aria-label="비교할 위치"></div>`;
  document.querySelector("#fixed").append(bar);
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "compare-title");
  dialog.id = "comparison";
  dialog.innerHTML = `
    <header><h2 id="compare-title">눈높이 비교</h2><button autofocus>지도로 돌아가기</button></header>
    <p></p>
    <label>비교 시각 <output for="compare-minute"></output>
      <input id="compare-minute" type="range" step="1"></label>
    <strong id="common"></strong>
    <div id="views"></div>`;
  document.body.append(dialog);
  const add = bar.querySelector("#add-site");
  const open = bar.querySelector("#open-compare");
  const saved = bar.querySelector("#saved-sites");
  const clock = dialog.querySelector("input");
  const views = dialog.querySelector("#views");
  const common = dialog.querySelector("#common");
  dialog.querySelector("button").onclick = () => dialog.close();
  const sites = new Map();
  let current;

  function update() {
    add.disabled = !current || sites.has(current.key) || sites.size === 2;
    open.disabled = !sites.size;
    open.textContent = `눈높이 비교 (${sites.size}/2)`;
    saved.replaceChildren();
    for (const site of sites.values()) {
      const remove = document.createElement("button");
      remove.textContent = `${site.name} ×`;
      remove.setAttribute("aria-label", `${site.name} 비교에서 삭제`);
      remove.onclick = () => {
        sites.delete(site.key);
        update();
        (add.disabled ? open : add).focus();
      };
      saved.append(remove);
    }
  }
  add.onclick = () => {
    sites.set(current.key, current);
    update();
    open.focus();
  };

  const span = ({ start, end }) => start === end ? label(start) : `${label(start)}–${label(end)}`;
  function display(entries, minute) {
    pause();
    dialog.querySelector("p").textContent = typeof equipment === "function" ? equipment() : equipment;
    clock.min = slider.min;
    clock.max = slider.max;
    clock.value = minute;
    const shared = rangesBetween(+clock.min, +clock.max, m =>
      entries.every(site => site.errorAt(m) !== undefined) ? 0 : undefined);
    common.hidden = entries.length < 2;
    common.textContent = `공통 시간대 · ${shared.map(span).join(", ") || "확인된 구간 없음"}`;
    views.replaceChildren();
    const renderers = entries.map(site => {
      const card = document.createElement("article");
      card.innerHTML = `
        <h3></h3><strong></strong>
        <div class="photo"><i hidden></i></div>
        <p class="direction"></p><p class="error"></p><p class="access"></p>
        <h4>촬영 시간대</h4>`;
      card.querySelector("h3").textContent = site.name;
      const access = card.querySelector(".access");
      const ranges = rangesBetween(+clock.min, +clock.max, site.errorAt);
      if (!ranges.length) card.append("확인된 구간 없음");
      for (const range of ranges) {
        const best = document.createElement("button");
        best.textContent = `${span(range)} · 최적 ${label(range.best)}`;
        best.onclick = () => {
          clock.value = range.best;
          show();
        };
        card.append(best);
      }
      views.append(card);
      const photo = card.querySelector(".photo");
      photo.style.aspectRatio = site.aspect;
      photo.style.maxWidth = `${site.aspect * 32}vh`;
      const marker = photo.querySelector("i");
      const canvas = document.createElement("canvas");
      if (site.paint) photo.prepend(canvas);
      return minute => {
        const caption = site.paint?.(canvas, minute, show);
        const { state, direction, error, x, y } = site.view(minute);
        const range = ranges.find(r => r.start <= minute && minute <= r.end);
        access.textContent = (site.accessAt?.(minute) ?? site.access) +
          (range && site.timing ? ` · ${site.timing(minute, range)}` : "");
        const status = card.querySelector("strong");
        status.textContent = `${label(minute)} · ${state}`;
        status.classList.toggle("matched", site.errorAt(minute) !== undefined);
        card.querySelector(".direction").textContent = caption ? `${caption} · ${direction}` : direction;
        card.querySelector(".error").textContent = error;
        marker.hidden = !(x >= 0 && x <= 100 && y >= 0 && y <= 100);
        if (!marker.hidden) {
          marker.style.left = `${x}%`;
          marker.style.top = `${y}%`;
        }
      };
    });
    const refresh = edit?.mount(dialog, entries, () => display(entries, slider.value));
    function show() {
      const m = clock.valueAsNumber;
      dialog.querySelector("output").value = label(m);
      clock.setAttribute("aria-valuetext", label(m));
      for (const render of renderers) render(m);
      refresh?.(m);
    }
    clock.oninput = show;
    show();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  open.onclick = () => display([...sites.values()], slider.value);
  if (edit) edit.single.onclick = () => display([current], slider.value);
  return site => {
    current = site;
    update();
  };
}
