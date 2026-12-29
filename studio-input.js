import { S, site, edit, clamp } from "./studio-model.js";
import { project, unproject } from "./studio-plan.js";
import { $, root } from "./studio-ui.js";
import { adjustZoom, scheduleMap } from "./studio-map.js";

export function bindGestures(setDesired, paintView, applyEdit) {
  const { hypot } = Math;
  let pendingView;
  let drag = null,
    mapDrag = null,
    pointers = new Map(),
    pinch = null;
  const photoEvent = (e) => {
    if (!drag) return;
    const { box, anchor } = drag;
    const [x, y] = unproject(
      (e.clientX - box.left - drag.dx) / box.width,
      (e.clientY - box.top - drag.dy) / box.height,
      S.lens,
    );
    setDesired(x, y);
    cancelAnimationFrame(pendingView);
    pendingView = requestAnimationFrame(() => {
      if (drag) paintView(anchor);
    });
  };
  $("#app").addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !e.target.closest("#app")) return;
    const photo = e.target.closest("#photo");
    if (photo && edit() && !drag && !e.target.closest(".frame-grid,.anchor-link")) {
      const box = photo.getBoundingClientRect(),
        [u, v] = project(S.x, S.y, S.lens);
      const hit = e.target.closest("#moon");
      drag = {
        id: e.pointerId,
        anchor: site(),
        box,
        dx: hit ? e.clientX - box.left - u * box.width : 0,
        dy: hit ? e.clientY - box.top - v * box.height : 0,
      };
      photo.setPointerCapture(e.pointerId);
      photo.classList.add("dragging");
      photoEvent(e);
      e.preventDefault();
      return;
    }
    const map = e.target.closest("#map");
    if (map && !e.target.closest("[data-do]")) {
      map.setPointerCapture(e.pointerId);
      map.classList.add("dragging");
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      mapDrag = { x: e.clientX, y: e.clientY, ox: S.mapX, oy: S.mapY };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = hypot(a[0] - b[0], a[1] - b[1]);
      }
      e.preventDefault();
    }
  });
  // 드래그 중 브라우저가 관성 스크롤을 시작해 직후의 탭을 취소하는 현상 방지
  $("#app").addEventListener(
    "touchmove",
    (e) => {
      if (!e.cancelable) return;
      if ((drag && e.target.closest("#photo")) || (pointers.size && e.target.closest("#map"))) {
        e.preventDefault();
      }
    },
    { passive: false },
  );
  $("#app").addEventListener("pointermove", (e) => {
    if (drag && e.pointerId === drag.id) return photoEvent(e);
    if (!pointers.has(e.pointerId) || !mapDrag) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()],
        d = hypot(a[0] - b[0], a[1] - b[1]),
        rect = $("#map").getBoundingClientRect();
      if (d > 5 && pinch > 5)
        adjustZoom(d / pinch, (a[0] + b[0]) / 2 - rect.left, (a[1] + b[1]) / 2 - rect.top);
      pinch = d;
      return;
    }
    S.mapX = mapDrag.ox + (mapDrag.x - e.clientX) / S.zoom;
    S.mapY = mapDrag.oy + (mapDrag.y - e.clientY) / S.zoom;
    scheduleMap();
  });
  function up(e) {
    if (drag && drag.id === e.pointerId) {
      if (e.type === "pointerup") photoEvent(e);
      drag = null;
      cancelAnimationFrame(pendingView);
      applyEdit();
      return;
    }
    if (pointers.has(e.pointerId)) {
      pointers.delete(e.pointerId);
      pinch = null;
      if (!pointers.size) {
        mapDrag = null;
        $("#map")?.classList.remove("dragging");
      } else {
        const [x, y] = [...pointers.values()][0];
        mapDrag = { x, y, ox: S.mapX, oy: S.mapY };
      }
    }
  }
  root.addEventListener("pointerup", up);
  root.addEventListener("pointercancel", up);
  $("#app").addEventListener(
    "wheel",
    (e) => {
      const map = e.target.closest("#map");
      if (!map || e.ctrlKey) return;
      e.preventDefault();
      const b = map.getBoundingClientRect();
      adjustZoom(Math.exp(-clamp(e.deltaY, -200, 200) / 630), e.clientX - b.left, e.clientY - b.top);
    },
    { passive: false },
  );
}
