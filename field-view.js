import { ridge } from "./alignment.js";
import { photoRay, projectPhoto } from "./field-photo.js";

// 광축과 모서리의 방위 차이를 북쪽 경계에서 풀어 낸다. 천정·천저가 들어오면 전 방위다.
export async function fieldOutline(site, fit, current) {
  const { width, height } = fit;
  const center = photoRay(fit, width / 2, height / 2).az;
  const offsets = [0, width].flatMap(x => [0, height].map(y =>
    (photoRay(fit, x, y).az - center + 540) % 360 - 180));
  const pole = [-90, 90].some(alt => {
    const p = projectPhoto(fit, { az: 0, alt });
    return p && p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height;
  });
  const start = pole ? -180 : Math.min(...offsets), end = pole ? 180 : Math.max(...offsets);
  const angles = Array.from({ length: 481 }, (_, i) => (center + start + (end - start) * i / 480 + 360) % 360);
  while (current()) {
    const queued = site.height.queueRays?.(site, angles);
    const points = queued ? [] : angles.map(az => {
      const line = ridge(site, az);
      if (line.missing || !line.edges.length) return null;
      return projectPhoto(fit, { az, alt: line.edges[0] });
    });
    const loading = site.height.load?.();
    if (!loading) return points;
    await loading;
  }
}

export function drawField(canvas, image, { controls, outline, check, cursor }) {
  const ctx = canvas.getContext("2d");
  const scale = canvas.width / image.width;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(scale, canvas.height / image.height);
  const size = image.width / Math.max(1, canvas.clientWidth);
  ctx.lineWidth = 2 * size;
  ctx.fillStyle = "#00ffdf";
  // 끊긴 구간이나 서로 다른 능선 사이를 선으로 이어 그리지 않는다.
  for (const p of outline) {
    if (p) ctx.fillRect(p.x - size, p.y - size, 2 * size, 2 * size);
  }
  function mark(point, color, text) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 9 * size, 0, 2 * Math.PI);
    ctx.strokeStyle = "#132e32";
    ctx.lineWidth = 4 * size;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * size;
    ctx.stroke();
    ctx.font = `bold ${14 * size}px sans-serif`;
    ctx.fillStyle = color;
    ctx.strokeStyle = "#132e32";
    ctx.strokeText(text, point.x + 12 * size, point.y);
    ctx.fillText(text, point.x + 12 * size, point.y);
  }
  controls.forEach((point, i) => mark(point, "white", String(i + 1)));
  if (check) {
    mark(check, "#ffdb52", "검사");
    mark({ x: check.x - check.dx, y: check.y - check.dy }, "#00ffdf", "");
  }
  if (cursor) mark(cursor, "#ffdb52", "+");
  ctx.restore();
}
