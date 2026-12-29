// 국토지리원 DEM5A와 벡터 타일을 Z15 기준 4×4칸으로 합성한 표시용 지도
export const atlasUrl = (name) => "examples/fuji/terrain/" + name + ".webp";

const cols = [
  [4, 10],
  [4, 10],
  [4, 10],
  [0, 10],
  [0, 10],
  [0, 10],
  [0, 6],
  [2, 6],
  [2, 6],
  [2, 6],
];
const origin = [28993, 12918];
export const topoCredit =
  '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">国土地理院 지도 가공</a>';

export function addTerrain(L, map, onChange) {
  const pane = map.createPane("contours");
  pane.style.zIndex = "190";
  pane.style.pointerEvents = "none";
  const corner = (i, j) => map.unproject([(origin[0] + 4 * i) * 256, (origin[1] + 4 * j) * 256], 15);
  const bounds = (i, j, endX = i + 1, endY = j + 1) => L.latLngBounds(corner(i, j), corner(endX, endY));
  const parts = [];
  cols.forEach(([start, end], i) => {
    for (let j = start; j <= end; j++) parts.push({ name: i + "-" + j, box: bounds(i, j) });
  });
  const overview = { name: "overview", box: bounds(0, 0, 10, 11) };
  const visible = new Map();
  function update() {
    const view = map.getBounds();
    const nearby = parts.filter((part) => part.box.overlaps(view));
    const next = new Set(nearby.length ? [overview] : []);
    if (map.getZoom() >= 13) nearby.forEach((part) => next.add(part));
    for (const [part, layer] of visible) {
      if (!next.has(part)) {
        layer.remove();
        visible.delete(part);
      }
    }
    for (const part of next) {
      if (visible.has(part)) continue;
      const layer = L.imageOverlay(atlasUrl(part.name), part.box, {
        pane: "contours",
        className: "fuji-terrain",
        interactive: false,
        zIndex: part === overview ? 1 : 2,
        attribution: topoCredit,
      }).addTo(map);
      visible.set(part, layer);
    }
    map.getContainer().classList.toggle("in-fuji", !!nearby.length);
    onChange?.(!!nearby.length);
  }
  map.whenReady(() => {
    update();
    map.on("moveend resize", update);
  });
}
// 정렬 지도의 셀 중심은 그대로 두고 같은 지도를 격자 아래에 맞춤
export function gridTerrain(grid, sites, L) {
  const label = document.querySelector("#gridSurface");
  const previous = "배경이 짙을수록 높은 지형";
  grid.classList.remove("has-terrain");
  grid.style.backgroundImage = "";
  label.textContent = previous;
  if (!L || sites.length !== 77) return;
  const point = (site) => L.CRS.EPSG3857.latLngToPoint(L.latLng(site.lat, site.lon), 15);
  const nw = point(sites[0]),
    se = point(sites[76]);
  const dx = (se.x - nw.x) / 10,
    dy = (se.y - nw.y) / 6;
  if (!(dx > 0 && dy > 0)) return;
  const x = nw.x - dx / 2 - origin[0] * 256,
    y = nw.y - dy / 2 - origin[1] * 256;
  const w = dx * 11,
    h = dy * 7;
  const images = [],
    positions = [];
  for (let i = Math.floor(x / 1024); i * 1024 < x + w; i++) {
    const range = cols[i];
    if (!range) continue;
    for (let j = Math.floor(y / 1024); j * 1024 < y + h; j++) {
      if (j < range[0] || j > range[1]) continue;
      images.push("url(" + atlasUrl(i + "-" + j) + ")");
      positions.push((100 * (i * 1024 - x)) / (w - 1024) + "% " + (100 * (j * 1024 - y)) / (h - 1024) + "%");
    }
  }
  if (!images.length) return;
  grid.style.backgroundSize = 102400 / w + "% " + 102400 / h + "%";
  grid.style.backgroundPosition = positions.join(",");
  grid.style.backgroundImage = images.join(",");
  grid.classList.add("has-terrain");
  label.innerHTML = topoCredit + " · 등고선과 도로는 위치 참고용";
}
