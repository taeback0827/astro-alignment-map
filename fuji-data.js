import { deleteFujiPack, fujiRelease, importFujiPack, restoreFujiPack } from "./fuji-pack.js";
import { skyLimit } from "./alignment.js";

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
      <p>압축을 풀지 않고 불러옵니다. A~D는 검사 중심을 옮깁니다. ZIP을 사용하면 전경과 천체까지의 건물 가림도 검사합니다. 구역 밖이나 높이를 모르는 건물은 미확인으로 남깁니다.</p>
    </div>`;
  const get = selector => container.querySelector(selector);
  const input = get("#packFile"), meter = get("progress"), status = get("#packStatus");
  const choose = get("#choosePack");
  const direct = get("#downloadPack"), cancel = get("#cancelPack"), reset = get("#deletePack");
  const toggle = get("#switchPack"), zones = get("#packZones");
  direct.hidden = document.querySelector('meta[name="fuji-pack"]')?.content !== fujiRelease.name;
  let active, cached, controller, report, verifying;
  let preferenceValue;
  try { preferenceValue = localStorage.getItem(preference); } catch { /* 저장 제한 */ }
  function display() {
    get("summary span").textContent = active ? "5 m급 · 10 m급 보완 · 건물 포함" : "온라인 GSI · 자료 자동 선택";
    zones.hidden = !active || !move;
    zones.replaceChildren();
    for (const zone of zones.hidden ? [] : active.zones) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = zone.id + " · " + zone.name;
      button.onclick = () => move(zone.center);
      zones.append(button);
    }
    toggle.hidden = !cached;
    toggle.textContent = active ? "온라인 자료 사용" : "고해상도 사용";
    reset.hidden = !cached?.saved && !preferenceValue;
  }
  function progress(text, value) {
    meter.value = value;
    status.textContent = text + " " + value + "%";
    report?.(status.textContent, true);
  }
  async function run(action, initial = false) {
    if (controller) return;
    controller = new AbortController();
    const { signal } = controller;
    const before = active;
    report?.(initial ? "저장한 자료 확인 중" : "자료 확인 중", true);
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
      report?.(status.textContent, false);
    }
    if (!initial && before !== active) change?.(active);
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
  return {
    ready, get pack() { return active; }, cancel: () => controller?.abort(),
    verify() {
      const pack = cached;
      if (!pack?.verify || verifying === pack) return;
      verifying = pack;
      pack.verify().then(() => {
        if (verifying === pack) verifying = undefined;
      }, error => {
        if (verifying === pack) verifying = undefined;
        if (pack !== cached) return;
        const wasActive = active === pack;
        cached = active = null;
        status.textContent = error.message;
        if (!status.textContent.includes("Z11")) status.textContent += " 온라인 Z11을 사용합니다.";
        container.open = true;
        display();
        report?.(status.textContent, false);
        if (wasActive) change?.(active);
      });
    },
    get available() { return cached ? "cached" : !direct.hidden ? "download" : "file"; },
    get busy() { return !!controller; },
    activate() {
      if (active || controller) return;
      if (cached) return run("toggle");
      if (!direct.hidden) return run("download");
      input.click();
    },
    watch(callback) {
      report = callback;
      if (controller) report(status.textContent || "저장한 자료 확인 중", true);
    },
    connect(onChange, onMove) {
      report = undefined;
      change = onChange;
      move = onMove;
      display();
    },
  };
}

// 구도 불일치 시각에도 선택한 지점의 천체 중심은 별도 검사
export function inspectFujiSky(site, result) {
  if (!site.observer || !site.height.fujiRay || result.fujiBuilding) return result;
  const ray = site.height.fujiRay(site, result.azimuth, result.altitude, skyLimit(site));
  return { ...result, fujiBuilding: ray };
}

// 지도·정렬 격자에서 같은 시선 판정과 사유 사용
export function fujiVerdict(site, result) {
  const front = result.anchor ?? site;
  const sky = result.trace ?? result.skyTrace;
  const { state } = result;
  if (result.group?.reason) {
    const code = state === "별 잘림" ? "outside" : state === "자료 부족" ? "missing"
      : result.group.reason.endsWith("건물 가림") ? "building" : "blocked";
    return [{ outside:"−", missing:"?", building:"▥", blocked:"×" }[code], code, result.group.reason];
  }
  if (state === "반경 밖") return ["○", "unchecked", "미검사 · 반경 밖"];
  if (state === "방향 불일치") return ["−", "outside", `방향 불일치 · ${front.az.toFixed(3)}°`];
  if (state.endsWith("가림")) {
    const terrain = (state === "전경 가림" ? front.trace : sky)?.state === "가림";
    const building = (state === "전경 가림" ? front.fujiBuilding : result.fujiBuilding)?.state === "가림";
    if (building && !terrain) return ["▥", "building", `${state} · 건물 가림`];
    return ["×", "blocked", `${state} · ${building ? "지형·건물" : "지형"} 가림`];
  }
  if (state === "자료 부족") {
    const missing = [front.fujiBuilding, front.trace, result.fujiBuilding, sky]
      .find(check => check?.state === "자료 부족");
    const reason = missing?.reason || (!Number.isFinite(front.ground) ? "지면 표고 없음" : "시선·기준점 미확인");
    return ["?", "missing", `자료 부족 · ${reason}`];
  }
  if (Number.isFinite(result.error)) {
    if ([front.trace, sky, front.fujiBuilding, result.fujiBuilding].every(check => check?.state === "통과")) {
      if (result.far) return ["◐", "partial", "기본 범위 통과 · 원거리 지형 미확인"];
      return ["✓", "passed", "통과 · 구도·지형·건물" + (front.sampled ? " · 전경 셀 표면 추정" : "")];
    }
    return ["?", "missing", "자료 부족 · 시선 미확인"];
  }
  return ["−", "outside", state === "불일치" ? "구도 밖" : state];
}
