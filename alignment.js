const rad = Math.PI / 180;
const earth = 6371000;

// 국토지리원 표고 타일: Z11, 북서쪽부터 256행, 단위 m.
function pixel(lat, lon) {
  return [
    Math.floor((lon + 180) / 360 * 524288),
    Math.floor((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) * 262144),
  ];
}

export async function terrain(lat, lon) {
  const [x, y] = pixel(lat, lon).map(v => Math.floor(v / 256));
  const tiles = new Map();
  await Promise.all(Array.from({ length: 9 }, async (_, i) => {
    const key = `${x + i % 3 - 1}/${y + Math.floor(i / 3) - 1}`;
    try {
      const response = await fetch(`https://cyberjapandata.gsi.go.jp/xyz/dem/11/${key}.txt`,
        { signal: AbortSignal.timeout(15000) });
      if (!response.ok) return;
      const cells = (await response.text()).trim().split(/,|\r?\n/);
      if (cells.length === 256 * 256) {
        tiles.set(key, Float64Array.from(cells, v => v.trim() ? Number(v) : NaN));
      }
    } catch (error) {
      if (!(error instanceof TypeError) && error.name !== "TimeoutError") throw error;
    }
  }));
  const height = (latitude, longitude) => {
    const [u, v] = pixel(latitude, longitude);
    const tile = tiles.get(`${Math.floor(u / 256)}/${Math.floor(v / 256)}`);
    return tile?.[v % 256 * 256 + u % 256];
  };
  height.cellAt = (latitude, longitude) => {
    const [u, v] = pixel(latitude, longitude);
    return v * 524288 + u;
  };
  return height;
}

function elevation(angle, height, eye) {
  return Math.atan2((earth + height) * Math.cos(angle) - earth - eye,
    (earth + height) * Math.sin(angle)) / rad;
}

// 전경 자체는 제외하되 마지막 30 m 미만 구간도 검사한다.
function sight(site, az, alt, limit, checkTargetCell) {
  const phi = site.lat * rad;
  const bearing = az * rad;
  const end = limit - 0.01;
  const steps = Math.ceil(end / 30);
  for (let i = 1; i <= steps; i++) {
    const m = Math.min(30 * i, end);
    const a = m / earth;
    const lat = Math.asin(Math.sin(phi) * Math.cos(a) +
      Math.cos(phi) * Math.sin(a) * Math.cos(bearing));
    const lon = site.lon + Math.atan2(Math.sin(bearing) * Math.sin(a) * Math.cos(phi),
      Math.cos(a) - Math.sin(phi) * Math.sin(lat)) / rad;
    const h = site.height(lat / rad, lon);
    if (!Number.isFinite(h)) return { state: "자료 부족", lastM: m, reason: "표고 누락" };
    if (elevation(a, h, site.eye) >= alt) {
      // 같은 표고 셀에서는 전경과 앞쪽 장애물을 식별할 수 없다.
      if (checkTargetCell && site.targetCell != null && site.height.cellAt(lat / rad, lon) === site.targetCell) {
        return { state: "자료 부족", lastM: m, reason: "전경과 같은 표고 셀" };
      }
      return { state: "가림", lastM: m, reason: "첫 가림 표본" };
    }
  }
  return { state: "통과", lastM: end };
}

export function viewpoint(plan, lat, lon, height) {
  const from = lat * rad;
  const to = plan.latitude * rad;
  const delta = (plan.longitude - lon) * rad;
  const east = Math.cos(to) * Math.sin(delta);
  const north = Math.cos(from) * Math.sin(to) - Math.sin(from) * Math.cos(to) * Math.cos(delta);
  const arc = Math.atan2(Math.hypot(east, north),
    Math.sin(from) * Math.sin(to) + Math.cos(from) * Math.cos(to) * Math.cos(delta));
  const distance = arc * earth;
  const eye = height(lat, lon) + 1.6;
  const az = (Math.atan2(east, north) / rad + 360) % 360;
  const alt = elevation(arc, plan.elevationM, eye);
  const targetCell = height.cellAt?.(plan.latitude, plan.longitude);
  const site = { lat, lon, height, eye, distance, az, alt, targetCell };
  if (distance > plan.radiusKm * 1000) site.foreground = "반경 밖";
  else if (![eye, distance, az, alt].every(Number.isFinite) || distance < 1 ||
      (targetCell != null && height.cellAt(lat, lon) === targetCell)) site.foreground = "자료 부족";
  else {
    site.observer = new Astronomy.Observer(lat, lon, eye);
    site.trace = sight(site, az, alt, distance, true);
    site.foreground = site.trace.state;
  }
  return site;
}

export function alignment(plan, site, date) {
  if (!site.observer) return { state: site.foreground };
  const moon = plan.target === "moon";
  const body = moon ? Astronomy.Body.Moon : Astronomy.Body.Star1;
  const eq = Astronomy.Equator(body, date, site.observer, true, true);
  const { azimuth, altitude } = Astronomy.Horizon(date, site.observer, eq.ra, eq.dec);
  const da = (azimuth - site.az) * rad;
  const h = altitude * rad;
  const f = site.alt * rad;
  // 광축은 전경, 카메라의 위쪽은 천정 방향. 센서 두 축에 각각 투영한다.
  const forward = Math.sin(h) * Math.sin(f) + Math.cos(h) * Math.cos(f) * Math.cos(da);
  const x = Math.atan2(Math.cos(h) * Math.sin(da), forward) / rad;
  const y = Math.atan2(Math.sin(h) * Math.cos(f) - Math.cos(h) * Math.sin(f) * Math.cos(da), forward) / rad;
  const dx = Math.abs(x - plan.offsetXDeg);
  const dy = Math.abs(y - plan.offsetYDeg);
  const result = { azimuth, altitude, x, y, state: "불일치" };
  if (site.foreground !== "통과") {
    result.state = site.foreground === "가림" ? "전경 가림" : site.foreground;
    return result;
  }
  if (forward <= 0 || dx > plan.toleranceDeg || dy > plan.toleranceDeg) return result;
  const radius = moon ? Math.asin(1737.4 / (eq.dist * Astronomy.KM_PER_AU)) / rad : 0;
  const outline = plan.mode === "outline";
  const edge = outline ? radius : 0;
  const half = size => Math.atan(size / (2 * plan.focalLengthMm)) / rad;
  if (Math.abs(x) + edge > half(plan.sensorWidthMm) ||
      Math.abs(y) + edge > half(plan.sensorHeightMm)) return result;
  if (outline && !moon) return { ...result, state: "윤곽 미확인" };
  const overlap = moon && !outline && Math.acos(Math.min(1, forward)) / rad <= radius;
  if (moon && !outline && plan.offsetXDeg === 0 && plan.offsetYDeg === 0 && !overlap) return result;
  const limit = Math.max(15000, site.distance + 2000);
  const rays = outline ? [-1, -0.5, 0, 0.5, 1] : [0];
  for (const t of rays) {
    const az = azimuth + t * radius / Math.cos(h);
    const alt = altitude - edge * Math.sqrt(1 - t * t);
    const line = sight(site, az, alt, limit, overlap);
    if (line.state !== "통과") {
      return { ...result, state: line.state === "가림" ? "천체 가림" : line.state, trace: line };
    }
  }
  return { ...result, state: overlap ? "전경 겹침" : "일치", error: Math.hypot(dx, dy) };
}
