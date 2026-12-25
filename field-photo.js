// 현장 사진 보정의 순수 기하 계산. 사진 바이트, DOM, 계획 저장소에 의존하지 않는다.
// 카메라 축은 오른쪽(+x)·아래(+y)·앞(+z), 세계 축은 동쪽(+x)·북쪽(+y)·위(+z)다.
const rad = Math.PI / 180;
const deg = value => value / rad;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => Math.hypot(...a);
const unit = a => { const n = norm(a); return n > 0 && Number.isFinite(n) ? a.map(v => v / n) : null; };
const aspectTolerance = 0.02;
const duplicatePx = 0.25;
const duplicateRad = 1e-6;

function directionOf(az, alt) {
  const A = az * rad, h = alt * rad;
  return [Math.cos(h) * Math.sin(A), Math.cos(h) * Math.cos(A), Math.sin(h)];
}

function angleBetween(a, b) {
  return Math.atan2(norm(cross(a, b)), Math.max(-1, Math.min(1, dot(a, b))));
}

function matrixVector(m, v) {
  return [0, 1, 2].map(i => m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]);
}

function transposeVector(m, v) {
  return [0, 1, 2].map(i => m[0][i] * v[0] + m[1][i] * v[1] + m[2][i] * v[2]);
}

function determinant(m) {
  return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}

function orthogonalityError(m) {
  let worst = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const value = m[0][i] * m[0][j] + m[1][i] * m[1][j] + m[2][i] * m[2][j];
      worst = Math.max(worst, Math.abs(value - (i === j ? 1 : 0)));
    }
  }
  return worst;
}

function normalizeIntrinsics(intrinsics) {
  if (!intrinsics) return null;
  const { width, height, sensorWidthMm, sensorHeightMm, focalLengthMm } = intrinsics;
  if (![width, height, sensorWidthMm, sensorHeightMm, focalLengthMm].every(v => Number.isFinite(v) && v > 0)) return null;
  if (width < 1 || height < 1) return null;
  if (Math.abs((width / height) / (sensorWidthMm / sensorHeightMm) - 1) > aspectTolerance) return null;
  const fx = width * focalLengthMm / sensorWidthMm;
  const fy = height * focalLengthMm / sensorHeightMm;
  if (![fx, fy].every(v => Number.isFinite(v) && v > 0)) return null;
  return { width, height, sensorWidthMm, sensorHeightMm, focalLengthMm, fx, fy };
}

function normalizePair(pair, intr) {
  if (!pair || typeof pair !== "object") return null;
  const { x, y, az, alt } = pair;
  if (![x, y, az, alt].every(Number.isFinite)) return null;
  if (x < 0 || x > intr.width || y < 0 || y > intr.height) return null;
  if (alt < -90 || alt > 90) return null;
  const normalizedAz = ((az % 360) + 360) % 360;
  const q = unit([(x - intr.width / 2) / intr.fx, (y - intr.height / 2) / intr.fy, 1]);
  const d = unit(directionOf(normalizedAz, alt));
  if (!q || !d) return null;
  return { x, y, az: normalizedAz, alt, q, d };
}

function isDuplicate(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y) < duplicatePx || angleBetween(a.d, b.d) < duplicateRad;
}

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique = [];
  for (const point of sorted) {
    const last = unique.at(-1);
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-12) unique.push(point);
  }
  if (unique.length < 3) return [];
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const point of unique) {
    while (lower.length >= 2 && turn(lower.at(-2), lower.at(-1), point) <= 0) lower.pop();
    lower.push(point);
  }
  for (let i = unique.length - 1; i >= 0; i--) {
    const point = unique[i];
    while (upper.length >= 2 && turn(upper.at(-2), upper.at(-1), point) <= 0) upper.pop();
    upper.push(point);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function polygonArea(points) {
  if (points.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    area += a[0] * b[1] - a[1] * b[0];
  }
  return Math.abs(area) / 2;
}

export function photoHullContains(fit, x, y) {
  const hull = fit?.hull;
  if (!Array.isArray(hull) || hull.length < 3 || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  let sign = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const value = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (Math.abs(value) < 1e-9) continue;
    if (!sign) sign = Math.sign(value);
    else if (Math.sign(value) !== sign) return false;
  }
  return true;
}

function coverage(intr, pairs) {
  const xs = pairs.map(p => p.x), ys = pairs.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  if ((maxX - minX) / intr.width < 0.4) return null;
  if ((maxY - minY) / intr.height < 0.2) return null;
  if (!(minX < intr.width / 2 && maxX > intr.width / 2)) return null;
  if (!(minY < intr.height / 2 && maxY > intr.height / 2)) return null;
  const hull = convexHull(pairs.map(p => [p.x, p.y]));
  if (polygonArea(hull) / (intr.width * intr.height) < 0.08) return null;
  return hull;
}

function largestEigenvector4(matrix) {
  const a = matrix.map(row => row.slice());
  const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  let converged = false;
  for (let sweep = 0; sweep < 64; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off = Math.max(off, Math.abs(a[p][q]));
    if (off < 1e-14) { converged = true; break; }
    for (let p = 0; p < 4; p++) {
      for (let q = p + 1; q < 4; q++) {
        const value = a[p][q];
        if (Math.abs(value) < 1e-16) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * value);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 4; k++) {
          const ap = a[p][k], aq = a[q][k];
          a[p][k] = c * ap - s * aq;
          a[q][k] = s * ap + c * aq;
        }
        for (let k = 0; k < 4; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 4; k++) {
          const vp = v[k][p], vq = v[k][q];
          v[k][p] = c * vp - s * vq;
          v[k][q] = s * vp + c * vq;
        }
      }
    }
  }
  if (!converged) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off = Math.max(off, Math.abs(a[p][q]));
    if (off > 1e-11) return null;
  }
  let index = 0;
  for (let i = 1; i < 4; i++) if (a[i][i] > a[index][index]) index = i;
  return [v[0][index], v[1][index], v[2][index], v[3][index]];
}

function rotationFromQuaternion([w, x, y, z]) {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

export function fitPhoto(intrinsics, controls) {
  const intr = normalizeIntrinsics(intrinsics);
  if (!intr || !Array.isArray(controls) || controls.length < 4) return null;
  const pairs = [];
  for (const control of controls) {
    const pair = normalizePair(control, intr);
    if (!pair) return null;
    if (pairs.some(existing => isDuplicate(existing, pair))) return null;
    pairs.push(pair);
  }
  const hull = coverage(intr, pairs);
  if (!hull) return null;
  // Horn의 단위 쿼터니언 방법. B = Σ q dᵀ, K의 최대 고유벡터가 q→d 회전이다.
  const B = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const { q, d } of pairs) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) B[i][j] += q[i] * d[j];
  }
  const [xx, xy, xz] = B[0], [yx, yy, yz] = B[1], [zx, zy, zz] = B[2];
  const K = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  const quaternion = largestEigenvector4(K);
  if (!quaternion) return null;
  const qUnit = unit(quaternion);
  if (!qUnit) return null;
  const rotation = rotationFromQuaternion(qUnit);
  if (!rotation.flat().every(Number.isFinite)) return null;
  if (orthogonalityError(rotation) > 1e-8 || Math.abs(determinant(rotation) - 1) > 1e-8) return null;
  for (const pair of pairs) {
    const camera = transposeVector(rotation, pair.d);
    if (!(camera[2] > 1e-9)) return null;
  }
  const fit = {
    intrinsics: { width: intr.width, height: intr.height, sensorWidthMm: intr.sensorWidthMm,
      sensorHeightMm: intr.sensorHeightMm, focalLengthMm: intr.focalLengthMm },
    width: intr.width, height: intr.height, fx: intr.fx, fy: intr.fy,
    controls: pairs.map(({ x, y, az, alt }) => ({ x, y, az, alt })),
    rotation, hull,
    tolerancePx: Math.max(3, 0.003 * Math.hypot(intr.width, intr.height)),
  };
  const residuals = [];
  for (const pair of pairs) {
    const projected = projectPhoto(fit, { az: pair.az, alt: pair.alt });
    if (!projected) return null;
    const predicted = matrixVector(rotation, pair.q);
    const dx = pair.x - projected.x, dy = pair.y - projected.y;
    residuals.push({
      x: pair.x, y: pair.y, az: pair.az, alt: pair.alt,
      dx, dy, px: Math.hypot(dx, dy),
      angleDeg: deg(angleBetween(predicted, pair.d)),
    });
  }
  fit.residuals = residuals;
  fit.maxResidualPx = Math.max(...residuals.map(r => r.px));
  fit.quality = residuals.every(r => Number.isFinite(r.px) && r.px <= fit.tolerancePx);
  return fit;
}

export function projectPhoto(fit, direction) {
  const rotation = fit?.rotation;
  if (!rotation || !direction) return null;
  const { width, height, fx, fy } = fit;
  const { az, alt } = direction;
  if (![width, height, fx, fy, az, alt].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const d = directionOf(((az % 360) + 360) % 360, alt);
  const p = transposeVector(rotation, d);
  if (!(p[2] > 0)) return null;
  const x = width / 2 + fx * p[0] / p[2];
  const y = height / 2 + fy * p[1] / p[2];
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

export function photoRay(fit, x, y) {
  const rotation = fit?.rotation;
  if (!rotation || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const { width, height, fx, fy } = fit;
  if (![width, height, fx, fy].every(v => Number.isFinite(v) && v > 0)) return null;
  const q = unit([(x - width / 2) / fx, (y - height / 2) / fy, 1]);
  if (!q) return null;
  const d = matrixVector(rotation, q);
  if (!d.every(Number.isFinite)) return null;
  return {
    az: ((deg(Math.atan2(d[0], d[1])) % 360) + 360) % 360,
    alt: deg(Math.asin(Math.max(-1, Math.min(1, d[2])))),
  };
}

export function validatePhoto(fit, holdout, clickRadiusPx = 0) {
  if (!fit?.rotation || !Array.isArray(fit.controls) || !fit.controls.length) return null;
  const intr = normalizeIntrinsics(fit.intrinsics);
  if (!intr) return null;
  const pair = normalizePair(holdout, intr);
  if (!pair) return null;
  for (const control of fit.controls) {
    const existing = normalizePair(control, intr);
    if (!existing || isDuplicate(existing, pair)) return null;
  }
  const projected = projectPhoto(fit, { az: pair.az, alt: pair.alt });
  if (!projected) return null;
  const dx = pair.x - projected.x, dy = pair.y - projected.y;
  const px = Math.hypot(dx, dy);
  const predicted = matrixVector(fit.rotation, pair.q);
  const angleDeg = deg(angleBetween(predicted, pair.d));
  const tolerancePx = fit.tolerancePx ?? Math.max(3, 0.003 * Math.hypot(intr.width, intr.height));
  const radius = Number.isFinite(clickRadiusPx) && clickRadiusPx > 0 ? clickRadiusPx : 0;
  const clickFloorDeg = deg(2 * Math.atan(radius / (2 * Math.min(fit.fx, fit.fy))));
  const trainingAngleDeg = Math.max(0, ...(fit.residuals ?? []).map(r => r.angleDeg).filter(Number.isFinite));
  return {
    dx, dy, px, angleDeg,
    quality: Number.isFinite(px) && px <= tolerancePx,
    tolerancePx,
    extrapolated: !photoHullContains(fit, pair.x, pair.y),
    clickFloorDeg,
    allowanceDeg: Math.max(trainingAngleDeg, angleDeg) + clickFloorDeg,
  };
}
