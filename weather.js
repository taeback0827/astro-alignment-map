import { displacement } from "./alignment.mjs";

function utc(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) ||
      new Date(value).toISOString() !== value.replace("Z", ".000Z")) throw Error("UTC 시각 오류");
  return Date.parse(value);
}

function number(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) throw Error("수치 범위 오류");
  return value;
}

export function parseWeather({source, issued, spacingKm, sites}) {
  if (typeof source !== "string" || !source.trim() || source.length > 120 ||
      !Array.isArray(sites) || !sites.length) throw Error("출처 또는 예보 지점 누락");
  const publication = utc(issued);
  number(spacingKm, Number.MIN_VALUE, 20000);
  return {source, issued:publication, spacingKm, sites:sites.map(site => {
    const ll = [number(site.latitude,-90,90), number(site.longitude,-180,180)];
    const radius = number(site.radiusKm,0,20000) * 1000;
    if (!Array.isArray(site.periods)) throw Error("유효 구간 누락");
    let end = publication;
    const periods = site.periods.map(({from, until, cloudPct, visibilityM}) => {
      const start = utc(from);
      if (start < end || (end = utc(until)) <= start) throw Error("예보 구간 오류");
      if (cloudPct != null) number(cloudPct,0,100);
      if (visibilityM != null) number(visibilityM,0,Infinity);
      return {start, end, cloudPct, visibilityM};
    });
    return {ll, radius, periods};
  })};
}

const stamp = ms => new Date(ms).toISOString().replace("T"," ").replace(".000Z","");
const coords = ll => ll.map(n => n.toFixed(6)).join(", ");

export function weatherAt(data, ll, time) {
  let nearest, distance = Infinity;
  for (const site of data.sites) {
    const d = displacement(ll, site.ll).metres;
    if (d <= site.radius && d < distance) {
      nearest = site;
      distance = d;
    }
  }
  if (!nearest) return "예보 지역 밖";
  const {periods} = nearest;
  const cell = "격자점 " + coords(nearest.ll);
  if (!periods.length) return "자료 누락 · " + cell;
  const hit = periods.find(p => time >= p.start && time < p.end);
  if (!hit) return (time < periods[0].start || time >= periods.at(-1).end ?
    "예보 범위 밖" : "자료 누락") + " · " + cell;
  const cloud = hit.cloudPct == null ? "누락" : hit.cloudPct + " %";
  const visibility = hit.visibilityM == null ? "누락" : hit.visibilityM / 1000 + " km";
  return `구름량 ${cloud} · 시정 ${visibility} · ${cell}\n유효 ${stamp(hit.start)} 이상 ~ ${stamp(hit.end)} 미만 (UTC)`;
}

export function weatherPanel(panel) {
  const file = panel.querySelector("input");
  const message = panel.querySelector("[role=status]");
  const current = panel.querySelector(".weather-current");
  const windows = panel.querySelector(".weather-windows");
  let data, view, generation = 0, sequence = 0, accepted = 0;
  function render() {
    current.replaceChildren();
    windows.replaceChildren();
    if (!panel.open || !view || !data) return;
    const {row, pin, anchor, days, plan} = view;
    const stale = Date.now() - data.issued >= 24*3600000;
    function line(parent, title, text) {
      const entry = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = title;
      entry.append(heading, text);
      parent.append(entry);
    }
    line(current, data.source, `발표 ${stamp(data.issued)} UTC · 격자 간격 ${data.spacingKm} km` +
      (stale ? " · 오래된 예보 (발표 후 24시간 이상)" : ""));
    const camera = pin ?? row.c?.ll;
    line(current, `${plan.date} ${row.label} · ${plan.timeZone}`, stamp(row.time) + " UTC");
    if (camera) line(current, (pin ? "고정 촬영지 " : "예상 촬영지 ") + coords(camera),
      weatherAt(data, camera, row.time));
    else line(current, "촬영지", "현재 시각에 후보 없음");
    line(current, "전경 " + coords(anchor), weatherAt(data, anchor, row.time));
    if (pin) for (const day of days) {
      for (const {start,end,best} of day.ranges) {
        const rows = day.rows;
        const {label,time} = rows[best];
        line(windows, `${day.plan.date} ${rows[start].label}–${rows[end].label} · 최소 오차 ${label}`,
          `촬영지 · ${weatherAt(data,pin,time)}\n전경 · ${weatherAt(data,anchor,time)}`);
      }
    }
  }
  function clear() {
    generation++;
    file.value = "";
    data = null;
    message.textContent = "불러온 예보 없음";
    render();
  }
  clear();
  panel.open = false;
  panel.ontoggle = render;
  panel.querySelector("button").onclick = clear;
  file.onchange = async () => {
    const selected = file.files[0];
    if (!selected) return;
    file.value = "";
    const request = ++sequence, epoch = generation;
    message.textContent = "예보 읽는 중";
    try {
      if (selected.size > 2*1024*1024) throw Error("2 MiB 초과");
      const next = parseWeather(JSON.parse(await selected.text()));
      if (epoch !== generation) return;
      if (data && (next.issued < data.issued || (next.issued === data.issued && request < accepted))) {
        if (request === sequence) message.textContent = "이전 발표 제외 · 기존 예보 유지";
        return;
      }
      data = next;
      accepted = request;
      if (request === sequence) message.textContent = "예보 불러옴";
      render();
    } catch {
      if (epoch === generation && request === sequence)
        message.textContent = "조회 오류 · JSON 형식과 용량 확인" + (data ? " · 기존 예보 유지" : "");
    }
  };
  return {
    update(next) { view = next; if (panel.open) render(); },
    close() { clear(); panel.open = false; panel.ontoggle = null; },
  };
}
