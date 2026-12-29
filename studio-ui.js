const icons = {
  expand: '<path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/>',
  shrink: '<path d="M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5"/>',
  photo:
    '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M8 6l1.4-2h5.2L16 6m1 4h1"/><circle cx="12" cy="13" r="3.5"/>',
  map: '<path d="M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16"/>',
  locate:
    '<circle cx="12" cy="12" r="7.6"/><circle cx="12" cy="12" r="2.1"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/>',
  pin: '<path d="M20 10c0 5-5 9.5-8 12-3-2.5-8-7-8-12a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.6"/>',
  close: '<path d="M6 6l12 12m0-12L6 18"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  arrow: '<path d="M3 12h17m-7-7 7 7-7 7"/>',
  left: '<path d="M21 12H4m7 7-7-7 7-7"/>',
  lens: '<circle cx="12" cy="12" r="9.5"/><path d="M12 2.5l5 9M20 7l-5 9m5 1H9M12 21.5l-5-9M4 17l5-9M4 7h11"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18m6-18v18M3 9h18M3 15h18"/>',
  info: '<circle cx="12" cy="12" r="9.25"/><path d="M12 11v5m0-9v.15" stroke-width="2.4"/>',
  compass:
    '<path d="M12 2 4.5 21 12 17l7.5 4z" stroke-width="1.6"/><path d="M5 20l7-16v13z" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 4v16m-8-8h16"/>',
  minus: '<path d="M4 12h16"/>',
  mountain: '<path d="M2 19 10 4l5 9 2-4 6 10zM7 10l3 2 2.7-2"/>',
  moon: '<path d="M20.8 14.9A9 9 0 0 1 9.1 3.2 9 9 0 1 0 20.8 14.9z"/><path d="m17 3 .6 2.4L20 6l-2.4.6L17 9l-.6-2.4L14 6l2.4-.6z"/>',
  calendar:
    '<rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M4 10h16M8 14h1m3 0h1m3 0h.1M8 17h1m3 0h1"/>',
  time: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2.5"/>',
  tune: '<path d="M3 7h4m6 0h8M3 17h8m6 0h4"/><circle cx="10" cy="7" r="3"/><circle cx="14" cy="17" r="3"/>',
  reset: '<path d="M4 10a8.1 8.1 0 1 1 2 8M4 4v6h6"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2.7"/><path d="M4 15H3V5a2 2 0 0 1 2-2h10v1"/>',
  leftHand:
    '<path d="M5.3 12.5 10 17V5a1.65 1.65 0 1 1 3.3 0v6-1.5a1.6 1.6 0 1 1 3.2 0v2a1.6 1.6 0 1 1 3.2 0V16c0 3-1.6 5.4-4.2 5.4h-4.7a3 3 0 0 1-2.3-1L3 14.5c-1.4-1.5.6-3.5 2.3-2z"/>',
  aim: '<path d="M3 8V4h5m8 0h5v4M3 16v4h5m8 0h5v-4"/><circle cx="12" cy="12" r="4"/>',
};
export function ic(name, size = 20, style = "") {
  return (
    '<svg viewBox="0 0 24 24" width="' +
    size +
    '" height="' +
    size +
    '" class="ic ' +
    style +
    '" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    icons[name] +
    "</svg>"
  );
}
export function btn(action, icon, label, css = "", content = "", extra = "") {
  return (
    '<button type="button" class="' +
    css +
    '" data-do="' +
    action +
    '" aria-label="' +
    label +
    '" title="' +
    label +
    '" ' +
    extra +
    ">" +
    (icon ? ic(icon) : "") +
    content +
    "</button>"
  );
}
export function markBrand() {
  return '<h1 class="brand" aria-label="사진구도"><svg width="35" height="33" viewBox="0 0 38 34" fill="none" aria-hidden="true"><path d="M3 11V6a3 3 0 0 1 3-3h6m14 0h6a3 3 0 0 1 3 3v5M3 23v5a3 3 0 0 0 3 3h6m14 0h6a3 3 0 0 0 3-3v-5" stroke="currentColor" stroke-width="2.65" stroke-linecap="round"/><path d="M6 25 16 10l6.2 10 3.2-5.2L32 25H6z" fill="currentColor"/><circle cx="24.5" cy="9" r="3.4" fill="currentColor"/></svg>사진구도</h1>';
}
export function diagram(k) {
  const [x, y] = [
    [16, 4.7],
    [16, 11],
    [25, 6],
  ][k];
  return (
    '<svg viewBox="0 0 32 25" width="34" height="27" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M2 22 12 15h8l10 7"/><circle cx="' +
    x +
    '" cy="' +
    y +
    '" r="3.3" fill="currentColor" stroke="none"/>' +
    (k === 0 ? '<path stroke-dasharray="1 2" d="M16 10v4"/>' : "") +
    "</svg>"
  );
}

export const places = ["남서 사면", "검봉 부근", "서쪽 능선"];
export const active = (b) => ' aria-pressed="' + String(!!b) + '"';
export const root = document.querySelector("#studio").shadowRoot;
export const $ = (q, el = root) => el.querySelector(q);
export const all = (q, el = root) => [...el.querySelectorAll(q)];
