import { framing } from "./alignment.mjs";
import { drawSketch } from "./composition.js";
import { lookDirection } from "./direction.js";
import { previewFor } from "./fuji-scene.js";

const el = id => document.getElementById(id);
const turn = az => +az.toFixed(2) % 360;
const bearing = az => lookDirection(az) + " · " + turn(az) + "°";

export function setupZoom(form, controls) {
  const field = form.elements.focalLengthMm;
  const mm = el("lensMm"), slider = el("zoomLens"), help = el("lensHelp");
  function apply(value) {
    field.value = value;
    field.dispatchEvent(new Event("input", {bubbles:true}));
  }
  for (const button of form.querySelectorAll("[data-mm]")) {
    button.onclick = () => apply(button.dataset.mm);
  }
  slider.oninput = () => apply(slider.value);
  mm.oninput = () => {
    if (mm.value && mm.validity.valid) return apply(mm.value);
    mm.setAttribute("aria-invalid","true");
    help.hidden = false;
    help.textContent = "18~600 mm 사이의 숫자를 입력하세요. 이전 초점거리를 유지 중입니다.";
    controls();
  };
  mm.onkeydown = e => {
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      if (e.key === "Escape") sync();
      controls();
    }
  };
  function sync() {
    const value = field.valueAsNumber;
    const outside = value < +slider.min || value > +slider.max;
    if (mm.value !== field.value) mm.value = field.value;
    mm.removeAttribute("aria-invalid");
    slider.value = field.value || slider.min;
    slider.setAttribute("aria-valuetext", slider.value + " mm");
    help.hidden = !outside;
    help.textContent = outside ? "장비 설정의 " + field.value + " mm 적용 중 · 슬라이더는 18~600 mm입니다." : "";
    for (const button of form.querySelectorAll("[data-mm]")) {
      button.setAttribute("aria-pressed", +button.dataset.mm === value);
    }
  }
  sync();
  form.addEventListener("planchange",sync);
}

// 선택한 후보와 목표 구도는 독립적이다. 사용자가 비교할 때만 관측점과 천체 위치를 함께 전환한다.
export function setupCamera(form, points, current) {
  const frame = el("frame"), marker = el("marker"), modes = el("viewModes");
  const side = el("viewSide"), dial = el("viewAz"), degrees = el("viewDegrees");
  const orbit = el("mockSide"), help = el("orbitHelp"), limit = el("viewWidth");
  const field = el("fieldMap"), goal = el("showGoal"), site = el("showSite");
  const hint = el("frameHint"), initialHint = hint.textContent;
  let selected, compare = false, view = {}, key, applied, activeAngle, raf, settle;

  // 슬라이더 조작 중에만 미리보기 해상도를 줄이고 손을 멈추면 원래 품질로 그린다.
  form.addEventListener("input", event => {
    if (event.target !== dial && event.target !== el("zoomLens")) return;
    clearTimeout(settle);
    settle = setTimeout(() => {
      settle = undefined;
      render();
    },140);
  },true);

  function describe() {
    hint.textContent = frame.classList.contains("placing")
      ? "십자를 놓을 곳을 누르세요. 천체와의 간격은 유지됩니다. 전경 옮기기를 다시 누르면 천체를 옮깁니다."
      : compare ? "선택한 위치와 시각의 계산 결과입니다. 수정은 ‘내 구도’에서 하세요."
      : el("vertical").getAttribute("aria-pressed") === "true" ? "좌우 고정 중 · 위아래로 끌어 간격 조절 · 일직선을 다시 누르면 해제"
      : selected ? "내 구도를 유지 중입니다. 촬영지 시점에서 실제 각도 차이를 확인하세요." : initialHint;
  }
  function showArrow() {
    const active = !orbit.hidden && (orbit.open || applied || view.az !== undefined || view.side) && !selected;
    field.classList.toggle("showLook",!!active && Number.isFinite(activeAngle));
    field.classList.toggle("lookSouth",activeAngle > 120 && activeAngle < 240);
    if (active) field.style.setProperty("--look-angle",activeAngle + "deg");
  }
  function orientation(terrain) {
    orbit.hidden = !terrain || compare;
    if (!orbit.hidden) {
      const {az,distance,ground,tripodM} = terrain.sample;
      activeAngle = turn(az);
      el("viewLabel").textContent = bearing(az);
      el("viewNeedle").setAttribute("transform","rotate(" + az + " 16 16)");
      for (const option of side.options) option.disabled = option.value === terrain.coincident;
      if (terrain.coincident && view.side === terrain.coincident) view.side = undefined;
      side.value = view.az !== undefined ? "orbit" : view.side || "";
      const angle = view.az ?? activeAngle;
      dial.value = angle;
      dial.setAttribute("aria-valuetext",bearing(az));
      if (degrees.valueAsNumber !== angle) degrees.value = angle;
      degrees.removeAttribute("aria-invalid");
      el("useDirection").disabled = false;
      const range = distance < 1000 ? Math.round(distance) + " m" : (distance/1000).toFixed(1) + " km";
      help.textContent = "모의 거리 " + range + " · " +
        (terrain.estimated ? "표고 범위 밖이라 기존 시점의 높이를 가정합니다." :
          "카메라 해발 약 " + Math.round(ground+tripodM) + " m") + " · 회전만으로 검색 방향은 바뀌지 않습니다.";
      el("ridgeWarning").hidden = !terrain.behind;
    }
    showArrow();
  }
  function render() {
    cancelAnimationFrame(raf);
    const plan = current();
    modes.hidden = !selected;
    if (!selected) compare = false;
    frame.classList.toggle("comparing",compare);
    goal.setAttribute("aria-pressed",!compare);
    site.setAttribute("aria-pressed",compare);
    describe();
    if (!plan || frame.hidden) return orientation();
    const shot = compare ? selected : null;
    const x = shot?.answer.x ?? plan.offsetXDeg, y = shot?.answer.y ?? plan.offsetYDeg;
    const point = framing(plan).project(x,y);
    marker.hidden = !point || Math.abs(point[0]) > plan.sensorWidthMm/2 || Math.abs(point[1]) > plan.sensorHeightMm/2;
    if (!marker.hidden) {
      marker.style.left = 50 + 100 * point[0] / plan.sensorWidthMm + "%";
      marker.style.top = 50 + 100 * point[1] / plan.sensorHeightMm + "%";
    }
    const front = points.current;
    const terrain = front && previewFor({...plan,shape:front.shape},shot?.site,view);
    orientation(terrain);
    drawSketch({...plan,offsetXDeg:x,offsetYDeg:y},point,front,terrain,shot,settle ? 336 : undefined);
    if (selected) {
      const {answer,site} = selected;
      const delta = n => Math.abs(n) < .001 ? "0.001° 미만" : +Math.abs(n).toFixed(3) + "°";
      const diff = ["좌우 " + delta(answer.x - plan.offsetXDeg),"상하 " + delta(answer.y - plan.offsetYDeg)];
      const parts = diff.map(label => {
        const span = document.createElement("span");
        span.textContent = label;
        return span;
      });
      el("shotOffset").replaceChildren("촬영지 " + selected.label + " · 방위 " + turn(site.az) + "° · 차이 ",parts[0]," / ",parts[1]);
    }
  }
  function show(shot) {
    selected = shot;
    render();
  }
  function reset() {
    const p = points.current;
    const next = p && [p.id,p.foreground,p.latitude,p.longitude].join("/");
    if (key !== next || applied !== p?.direction) {
      const samePoint = key === next;
      key = next;
      applied = p?.direction;
      if (applied) {
        if (!samePoint || turn(applied.az) !== activeAngle) {
          view = {side:samePoint ? view.side : undefined,az:applied.az};
        }
        limit.value = String(applied.width);
        if (!limit.value) limit.value = "10";
      } else if (!samePoint) view = {};
    }
    el("directionLimit").hidden = !applied || !p || p.foreground !== "mountain" || !!p.shape;
    if (applied) el("limitText").textContent = "검색 방향 " + bearing(applied.az) + " ±" + applied.width + "°";
    show();
  }
  function rotate(value) {
    view.az = value;
    if (degrees.valueAsNumber !== value) degrees.value = value;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(render);
  }
  site.onclick = goal.onclick = event => {
    if (event.currentTarget === site && frame.classList.contains("placing")) el("placeFront").click();
    compare = event.currentTarget === site;
    render();
    // 시점을 직접 바꾼 경우에만 가려진 그림을 탐색 막대 아래로 이동
    if (event.isTrusted && !frame.hidden) frame.scrollIntoView({block:"nearest"});
  };
  orbit.ontoggle = showArrow;
  side.onchange = () => {
    view = side.value === "orbit" ? {...view,az:activeAngle} : {side:side.value};
    render();
  };
  dial.oninput = () => rotate(dial.valueAsNumber);
  for (const button of orbit.querySelectorAll("[data-az]")) {
    button.onclick = () => rotate(+button.dataset.az);
  }
  degrees.oninput = () => {
    if (degrees.value && degrees.validity.valid) return rotate(degrees.valueAsNumber);
    cancelAnimationFrame(raf);
    degrees.setAttribute("aria-invalid","true");
    el("useDirection").disabled = true;
    help.textContent = "촬영 방위를 0~360°로 입력하세요. 북쪽은 0°와 360°입니다.";
  };
  degrees.onkeydown = e => {
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      if (e.key === "Escape" || degrees.value && degrees.validity.valid) render();
    }
  };
  el("useDirection").onclick = () => {
    if (orbit.hidden || !degrees.value || !degrees.validity.valid) return;
    points.setDirection({az:degrees.valueAsNumber % 360,width:+limit.value});
    orbit.open = false;
  };
  el("clearDirection").onclick = () => points.setDirection();
  form.addEventListener("planchange",reset);
  return { show, describe };
}
