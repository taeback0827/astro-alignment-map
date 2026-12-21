import { zoneLabel } from "./dates.js";

const key = "lastFieldCard";

// 편집 중인 다른 전경이나 목록 순서는 이 카드의 계산 조건이 아니다.
function conditions(plan) {
  // 지도에서만 쓰는 달 모양 필터는 저장된 계획과 비교하지 않는다.
  const { options, phaseFilter, brightOnly, ...values } = plan;
  if (plan.target === "moon") values.moonCriterion ??= "center";
  if (!["lower", "contour"].includes(values.moonCriterion)) delete values.contactToleranceDeg;
  return JSON.stringify(Object.fromEntries(Object.keys(values).sort().map(k => [k, values[k]])));
}

export function lastCard(readPlan) {
  const line = document.querySelector("#lastCard");
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    line.hidden = !saved;
    if (!saved) return;
    const plan = readPlan(saved.id);
    const changed = !plan || conditions(plan) !== saved.conditions;
    line.textContent = `마지막 현장 카드 · ${saved.label}` +
      (changed ? " · 변경 전 조건입니다. 새 결과를 다시 저장하세요." : " · 저장 당시 조건입니다.");
  } catch {
    line.hidden = true;
  }
}

// 지도 대신 직접 그린 눈높이 사진과 화면에서 겹쳐 보이던 기준점만 담는다.
function picture(preview, marker, blocked, { frameX = 50, frameY = 50 }) {
  const canvas = document.createElement("canvas");
  canvas.width = preview.width;
  canvas.height = preview.height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#142f3d";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(preview, 0, 0);
  ctx.save();
  ctx.translate(canvas.width * frameX / 100, canvas.height * frameY / 100);
  ctx.fillStyle = "#fff";
  ctx.fillRect(-14, -1, 28, 2);
  ctx.fillRect(-1, -14, 2, 28);
  if (blocked) {
    ctx.strokeStyle = "#ff9271";
    ctx.lineWidth = 3;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.restore();
  if (marker.x !== undefined) {
    ctx.fillStyle = "#ffcd63";
    ctx.beginPath();
    ctx.arc(marker.x / 100 * canvas.width, marker.y / 100 * canvas.height, 5, 0, 2 * Math.PI);
    ctx.fill();
  }
  return canvas.toDataURL();
}

export function saveCard({ plan, id, name, target, site, time, calculated, marker, roof, interval }) {
  const text = document.createElement("span");
  const escape = value => {
    text.textContent = value;
    return text.innerHTML;
  };
  const content = selector => escape(document.querySelector(selector).innerText);
  const sky = document.querySelector("#m31Sky");
  const limits = sky.querySelector('[aria-pressed="true"]')
    ? [...sky.querySelectorAll("input")].map(input => `${input.labels[0].textContent.trim()} ${input.value}`).join(" · ")
    : "하늘 조건 미적용";
  const bearing = Number.isFinite(site.az) ? `${site.az.toFixed(3)}°` : "미확인";
  const phase = plan.phaseFilter;
  const moonFilter = phase
    ? `달 밝은 면적 ${phase.min}–${phase.max}% · ${document.querySelector("#trend").selectedOptions[0].text}`
    : "";
  const label = `${name} · ${plan.date} ${time} · ${plan.focalLengthMm} mm`;
  const html = `<!doctype html>
<html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>현장 카드 · ${escape(label)}</title>
<style>
body { margin: auto; max-width: 680px; padding: 20px; color: #153a40; font: 16px/1.5 system-ui, sans-serif; overflow-wrap: anywhere }
h1, h2, p { margin: 8px 0 }
h1 { font-size: 1.5em }
h2 { font-size: 1.15em; border-top: 1px solid #abc6c3; padding-top: 8px }
strong { color: #006760 }
button { float: right; padding: 10px 18px; background: #006760; color: white; border: none; border-radius: 6px; font: inherit }
img { display: block; max-width: 100%; max-height: 40vh; margin: 10px auto }
p { white-space: pre-line }
small { display: block; color: #395861 }
@media print { button { display: none } body { padding: 0; font-size: 10pt; color: black } img { max-height: 65mm } }
</style>
<button onclick="window.print()">인쇄</button>
<small>현장 카드 · ${escape(plan.date)} · ${escape(zoneLabel(plan.timeZone, new Date(plan.date)))}</small>
<h1>${escape(name)} · ${escape(target)}</h1>
<strong>${escape(time)} · ${content("#location")}</strong>
<p>촬영지 → 전경 · 북쪽에서 시계 방향 ${bearing}</p>
<h2>촬영 시간대 · 1분 간격 ${escape(interval)}</h2>
<p>${content("#windows") || "확인된 일치 구간 없음"}</p>
<p>${content("#precision")}</p>
${sky.hidden ? "" : `<p>${content("#skyNow")}</p>
<p>${escape(limits)} · ${content("#skyPass")} ${content("#skyExcluded")}</p>`}
<strong>접근 근거는 선택 시각 기준 · 날씨와 밝기 미확인</strong>
<h2>${escape(time)} 예상 구도 · ${escape(plan.focalLengthMm)} mm</h2>
${site.observer ? `<img alt="전경과 천체의 눈높이 예상 구도" src="${picture(document.querySelector("#preview"), marker, site.foreground === "가림", plan)}">` : ""}
<small>${content("#fixedCaption")}</small>
<h2>기하 추정 및 지형 검사</h2>
<p>${content("#clearance")}</p>
<p>${content("#detail")}</p>
<h2>계산 당시 조건 · ${escape(new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "medium" }).format(new Date(calculated)))} (이 기기 시간)</h2>
<p>${content("#summary")} · 센서 ${escape(plan.sensorWidthMm)} × ${escape(plan.sensorHeightMm)} mm</p>
<p>${escape(moonFilter)} ${plan.brightOnly ? "밝은 호에만 접촉" : ""}</p>
<small>저장 후 바뀐 계획은 반영되지 않습니다. 대기 굴절 제외 · ${roof ? content("#credit") : "일본 국토지리원 표고 타일 가공"} · Astronomy Engine 2.1.19</small>
</html>`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  link.download = `field-${plan.date}-${time.slice(0, 5).replace(":", "")}-${plan.focalLengthMm}mm.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  try {
    localStorage.setItem(key, JSON.stringify({ id, label, conditions: conditions(plan) }));
  } catch {
    return "파일 다운로드를 요청했지만 이 브라우저에 비교용 조건을 저장하지 못했습니다.";
  }
  return "다운로드한 HTML 파일을 열어 통신 없이 확인하거나 인쇄하세요.";
}
