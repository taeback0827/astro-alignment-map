import { deleteFujiPack, fujiRelease, importFujiPack, restoreFujiPack } from "./fuji-pack.js";

const preference = "fujiTerrainVersion";
const size = (fujiRelease.bytes / 1e6).toFixed(1) + " MB";

async function download(progress, signal) {
  const response = await fetch(fujiRelease.name, {
    headers: { "X-Fuji-Release": fujiRelease.name },
    signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
  });
  if (!response.ok || !response.body) throw new Error("자료 서버 연결 실패");
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    if (received > fujiRelease.bytes) {
      await reader.cancel();
      throw new Error("파일 크기 초과");
    }
    chunks.push(value);
    progress("내려받는 중", Math.floor(received / fujiRelease.bytes * 100));
  }
  return new Blob(chunks);
}

export function setupFujiData(container, change, move) {
  container.innerHTML = `
    <summary>후지산 지형 · <span></span></summary>
    <div class="packBody">
      <div class="packTools">
        <button type="button" id="downloadPack" hidden>바로 받기 · ${size}</button>
        <a href="${fujiRelease.url}" target="_blank" rel="noopener">GitHub에서 ZIP 받기 (${size})</a>
        <button type="button" id="choosePack">ZIP 불러오기</button>
        <input id="packFile" type="file" accept=".zip,application/zip" aria-label="후지산 ZIP" hidden>
      </div>
      <div class="packTools">
        <progress max="100" aria-label="후지산 자료 처리" hidden></progress>
        <button type="button" id="cancelPack" hidden>취소</button>
        <span id="packStatus" role="status"></span>
      </div>
      <div class="packTools" id="packZones" hidden></div>
      <div class="packTools">
        <button type="button" id="switchPack" hidden></button>
        <button type="button" id="deletePack" hidden>저장본 삭제</button>
      </div>
      <p>압축을 풀지 않고 불러옵니다. A~D는 검사 중심을 옮깁니다. 자료 밖은 미확인으로 남으며 건물 가림은 아직 계산하지 않습니다.</p>
    </div>`;
  const get = selector => container.querySelector(selector);
  const input = get("#packFile"), meter = get("progress"), status = get("#packStatus");
  const choose = get("#choosePack");
  const direct = get("#downloadPack"), cancel = get("#cancelPack"), reset = get("#deletePack");
  const toggle = get("#switchPack"), zones = get("#packZones");
  let active, cached, controller;
  let preferenceValue;
  try { preferenceValue = localStorage.getItem(preference); } catch { /* 저장 제한 */ }
  function display() {
    get("summary span").textContent = active ? "5 m급 · 10 m급 보완" : "온라인 Z11 · 자료 변경";
    zones.hidden = !active;
    zones.replaceChildren();
    for (const zone of active?.zones ?? []) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = zone.id + " · " + zone.name;
      button.onclick = () => move(zone.center);
      zones.append(button);
    }
    toggle.hidden = !cached;
    toggle.textContent = active ? "온라인 Z11 사용" : "고해상도 사용";
    reset.hidden = !cached?.saved && !preferenceValue;
  }
  function progress(text, value) {
    meter.value = value;
    status.textContent = text + " " + value + "%";
  }
  async function run(action, initial = false) {
    if (controller) return;
    controller = new AbortController();
    const { signal } = controller;
    const before = active;
    meter.hidden = false;
    cancel.hidden = action === "delete";
    for (const control of [choose, toggle, reset, direct, zones]) control.inert = true;
    try {
      if (action === "delete") {
        await deleteFujiPack();
        cached = active = null;
      } else if (action === "toggle") {
        active = active ? null : cached;
      } else if (initial) {
        cached = await restoreFujiPack(progress, signal);
        active = preferenceValue === "online" ? null : cached;
        if (!cached && preferenceValue !== "online") throw new Error("저장본이 없습니다. 온라인 Z11을 사용합니다. ZIP을 다시 선택하세요.");
      } else {
        let file = input.files[0];
        if (action === "download") {
          progress("내려받는 중", 0);
          try {
            file = await download(progress, signal);
          } catch {
            throw new Error("내려받지 못했습니다. GitHub에서 ZIP을 받아 직접 선택하세요.");
          }
        }
        cached = active = await importFujiPack(file, progress, signal);
      }
      status.textContent = cached ? (cached.warning || `v${fujiRelease.version} · ${size} 저장됨`) : "저장본을 삭제했습니다.";
      if (!initial) {
        preferenceValue = cached?.saved ? (active ? fujiRelease.version : "online") : null;
        try {
          if (preferenceValue) localStorage.setItem(preference, preferenceValue);
          else localStorage.removeItem(preference);
        } catch { status.textContent += " 자료 선택은 현재 화면에만 적용됩니다."; }
      }
    } catch (error) {
      status.textContent = signal.aborted ? "취소했습니다." : error.message;
      if (initial && !status.textContent.includes("Z11")) status.textContent += " 온라인 Z11을 사용합니다.";
      if (initial) container.open = true;
    } finally {
      controller = null;
      input.value = "";
      meter.hidden = cancel.hidden = true;
      for (const control of [choose, toggle, reset, direct, zones]) control.inert = false;
      display();
    }
    if (!initial && before !== active) change(active);
  }
  cancel.onclick = () => controller?.abort();
  choose.onclick = () => input.click();
  direct.onclick = () => run("download");
  input.onchange = () => { if (input.files.length) run("file"); };
  reset.onclick = () => run("delete");
  toggle.onclick = () => run("toggle");
  container.ontoggle = async () => {
    if (!container.open || !direct.hidden || !["127.0.0.1", "localhost"].includes(location.hostname)) return;
    try {
      const response = await fetch("fuji-data.js", { method: "HEAD" });
      direct.hidden = response.headers.get("X-Fuji-Release") !== fujiRelease.name;
    } catch { /* 정적 서버는 수동 파일 선택 지원 */ }
  };
  display();
  const ready = preferenceValue ? run("restore", true) : Promise.resolve();
  return { ready, get pack() { return active; }, cancel: () => controller?.abort() };
}
