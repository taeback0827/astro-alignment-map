const key = "shootingPlan";

export function readPlan() {
  try {
    const plan = JSON.parse(localStorage.getItem(key));
    if (!plan || !Number.isFinite(plan.latitude) || !Number.isFinite(plan.longitude)
      || !["moon", "M31"].includes(plan.target) || !(plan.focalLengthMm > 0)) return null;
    return plan;
  } catch {
    return null;
  }
}

const form = document.querySelector("#plan");
if (form) {
  const fields = [...form.querySelectorAll("input, select")];
  const frame = document.querySelector("#frame");
  const marker = document.querySelector("#marker");
  const box = document.querySelector("#tolerance");
  const angles = document.querySelector("#angles");
  const result = document.querySelector("#result");
  const saved = readPlan();
  if (saved) {
    for (const field of fields) if (Object.hasOwn(saved, field.name)) field.value = saved[field.name];
  }

  const degrees = 180 / Math.PI;
  const angle = (distance, focal) => Math.atan(distance / focal) * degrees;

  function update() {
    const zone = form.elements.timeZone;
    try {
      new Intl.DateTimeFormat("ko", { timeZone: zone.value });
      zone.setCustomValidity("");
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      zone.setCustomValidity("Asia/Tokyo처럼 입력하세요.");
    }
    const errors = [];
    for (const field of fields) {
      if (field.validity.valid) continue;
      let reason = "값을 입력하세요.";
      if (field.validity.customError) reason = field.validationMessage;
      if (field.validity.rangeUnderflow) reason = `${field.min} 이상으로 입력하세요.`;
      if (field.validity.rangeOverflow) reason = `${field.max} 이하로 입력하세요.`;
      errors.push(`${field.labels[0].firstChild.textContent}: ${reason}`);
    }
    frame.hidden = errors.length > 0;
    result.classList.toggle("error", frame.hidden);
    if (frame.hidden) {
      try { localStorage.removeItem(key); } catch { /* 저장소 접근 제한 */ }
      angles.textContent = "";
      result.textContent = errors.join(" ");
      return;
    }

    const plan = Object.fromEntries(fields.map(field =>
      [field.name, field.type === "number" ? field.valueAsNumber : field.value]
    ));
    let stored = true;
    try { localStorage.setItem(key, JSON.stringify(plan)); } catch { stored = false; }
    const { sensorWidthMm: width, sensorHeightMm: height, focalLengthMm: focal,
      offsetXDeg: x, offsetYDeg: y, toleranceDeg: tolerance } = plan;
    const halfX = angle(width / 2, focal);
    const halfY = angle(height / 2, focal);
    angles.textContent = `가로 ${(2 * halfX).toFixed(2)}° · 세로 ${(2 * halfY).toFixed(2)}°`;
    frame.style.aspectRatio = `${width} / ${height}`;
    frame.style.width = `min(100%, ${52 * width / height}vh)`;

    // 기준점이 광축에 있을 때 각 축의 각도를 센서 위 백분율로 바꾼다.
    const position = (offset, size) => {
      const limit = angle(size / 2, focal);
      if (offset <= -limit) return 0;
      if (offset >= limit) return 100;
      return 50 + 100 * focal * Math.tan(offset / degrees) / size;
    };
    const inside = Math.abs(x) <= halfX && Math.abs(y) <= halfY;
    marker.hidden = !inside;
    marker.style.left = `${position(x, width)}%`;
    marker.style.top = `${position(-y, height)}%`;
    box.hidden = tolerance === 0 || Math.abs(x) > halfX + tolerance || Math.abs(y) > halfY + tolerance;
    box.style.inset = [
      position(-y - tolerance, height), position(-x - tolerance, width),
      position(y - tolerance, height), position(x - tolerance, width),
    ].map(value => `${value}%`).join(" ");

    const name = plan.target === "moon" ? "달" : "M31";
    result.textContent = inside ? `${name} 중심이 화면 안에 있습니다.`
      : `${name} 중심이 화면 밖입니다. 간격이나 초점거리를 줄이세요.`;
    if (plan.mode === "outline" && inside) {
      result.textContent += " 전체 윤곽은 미확인입니다. 관측 시각과 위치에 따른 겉보기 크기와 방향이 필요합니다.";
    }
    if (!stored) result.textContent += " 브라우저 저장소에 접근할 수 없어 변경 사항을 저장하지 못했습니다.";
  }

  function move(event) {
    const rect = frame.getBoundingClientRect();
    const { sensorWidthMm, sensorHeightMm, focalLengthMm } = form.elements;
    const horizontal = (event.clientX - rect.left) / rect.width - 0.5;
    const vertical = 0.5 - (event.clientY - rect.top) / rect.height;
    form.elements.offsetXDeg.value = angle(horizontal * sensorWidthMm.valueAsNumber, focalLengthMm.valueAsNumber).toFixed(5);
    form.elements.offsetYDeg.value = angle(vertical * sensorHeightMm.valueAsNumber, focalLengthMm.valueAsNumber).toFixed(5);
    update();
  }

  frame.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    frame.setPointerCapture(event.pointerId);
    move(event);
  });
  frame.addEventListener("pointermove", event => {
    if (frame.hasPointerCapture(event.pointerId)) move(event);
  });
  form.addEventListener("input", update);
  update();
}
