const el = id => document.getElementById(id);

// Leaflet는 좌표와 배율만 바꾸므로 문서 안의 이동은 따로 처리한다.
export function jumpTo(id) {
  const target = el(id);
  if (!target?.getClientRects().length) return;
  if (el("forecast").contains(target)) el("mapSettings").open = false;
  target.focus({ preventScroll: true });
  let destination = target;
  if (id === "mapBoard") {
    const needed = el("resultNav").offsetHeight + target.offsetHeight + el("clock").parentElement.offsetHeight;
    destination = needed + 12 > innerHeight ? el("geo") : el("mapResults");
  }
  destination.scrollIntoView({ block: "start" });
}

// 재생이나 지도 갱신으로 사용자의 스크롤을 바꾸지 않는다.
export function revealMap() {
  const geo = el("geo").getBoundingClientRect();
  const clock = el("clock").getBoundingClientRect();
  if (geo.top < el("resultNav").offsetHeight || clock.bottom > innerHeight ||
      el("viewBoard").getBoundingClientRect().bottom < 0) jumpTo("mapBoard");
}

export function setupWorkspace() {
  const editor = el("editor");
  const results = el("forecast");
  const scrub = results.querySelector(".scrub");
  const planNav = el("planNav");
  const resultNav = el("resultNav");
  const sizes = new Map([
    [scrub, "--scrub-height"], [planNav, "--nav-height"], [resultNav, "--nav-height"],
    [results.querySelector(".mapStack"), "--stack-height"]
  ]);
  const resize = new ResizeObserver(entries => {
    for (const {target} of entries) {
      if (target.offsetHeight) document.documentElement.style.setProperty(sizes.get(target), target.offsetHeight + "px");
    }
  });
  for (const element of sizes.keys()) resize.observe(element);

  for (const button of document.querySelectorAll("button[data-jump]")) {
    button.setAttribute("aria-controls", button.dataset.jump);
    button.addEventListener("click", () => jumpTo(button.dataset.jump));
  }
  const settings = el("mapSettings");
  settings.addEventListener("toggle", () => {
    if (settings.open && settings.getBoundingClientRect().top < resultNav.offsetHeight) {
      el("mapResults").scrollIntoView({block: "start"});
    }
  });
  el("goCalculate").onclick = () => {
    if (el("goCalculate").dataset.fuji) {
      const target = el("goCalculate").dataset.fuji;
      const search = el("searchFuji");
      const box = search.getBoundingClientRect();
      if (target === "fieldActions" && !search.disabled && box.top >= planNav.getBoundingClientRect().bottom &&
          box.bottom <= innerHeight) search.click();
      else jumpTo(target);
      return;
    }
    el("calculate").click();
    if (editor.hidden) return;
    if (!el("conflict").hidden) el("conflict").scrollIntoView({block: "center"});
    else if (el("problem").textContent || el("shapeResults").childElementCount) {
      el("calculate").scrollIntoView({block: "center"});
    } else if (el("result").classList.contains("error") && !el("plan").contains(document.activeElement)) {
      el("result").scrollIntoView({block: "center"});
    }
  };

  // 상단에 고정된 지도와 오른쪽 열이 동시에 보이면 직접 선택한 섹션이 우선이다.
  function highlight() {
    const nav = results.hidden ? planNav : resultNav;
    const buttons = nav.querySelectorAll("[data-jump]");
    const pinnedTime = !results.hidden && getComputedStyle(scrub).position === "sticky";
    const edge = nav.getBoundingClientRect().bottom + (pinnedTime ? scrub.offsetHeight : 0) + 48;
    let active = buttons[0];
    for (const button of buttons) {
      const section = el(button.dataset.jump);
      const box = section.getBoundingClientRect();
      if (box.bottom <= edge) continue;
      if (box.top <= edge && (active === buttons[0] || box.top > 0)) active = button;
      if (section.contains(document.activeElement) && box.top < innerHeight) {
        active = button;
        break;
      }
    }
    const previous = nav.querySelector("[aria-current]");
    if (active === previous) return;
    previous?.removeAttribute("aria-current");
    active.setAttribute("aria-current", "location");
  }
  document.addEventListener("focusin", highlight);
  document.addEventListener("scroll", highlight, { passive: true });
  window.addEventListener("resize", highlight);
  highlight();
}
