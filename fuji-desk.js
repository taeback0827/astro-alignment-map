import { accessAt } from "./access.js";
import { loadGround, roadLabel } from "./fuji-ground.js";
import { fitBody } from "./studio-plan.js";
import { setupZoom } from "./fuji-camera.js";
import { readFujiPoint, hasPointTiles } from "./fuji-point.js";
import { findFujiShots, inFuji, nextFujiDay, shotWindow } from "./fuji-search.js";
import { fujiRelease } from "./fuji-pack.js";
import { deskMap } from "./fuji-desk-map.js";
import { prepareSketch } from "./fuji-scene.js";
import { jumpTo } from "./workspace.js";

const el = id => document.getElementById(id);
const coords = (lat,lon) => lat.toFixed(7) + ", " + lon.toFixed(7);
const metric = m => m < 1000 ? Math.round(m) + " m" : (m/1000).toFixed(1) + " km";

export function setupDesk({ current, transfer, points, useFujiData, evidence, draw, open }) {
  const form = el("plan"), fields = form.elements;
  const feedback = el("fieldFeedback"), search = el("searchFuji"), stop = el("stopFuji");
  const file = el("fieldZip"), help = el("searchHelp");
  const info = el("fieldLocation"), panel = el("fieldShots");
  const data = useFujiData();
  let pointRequest, task, waiting, lastPoint, matches = [], chosen, currentKey, alternative, original;
  const empty = el("emptyShots"), exclusions = el("exclusions");
  const otherDay = el("otherDay"), dayStatus = el("dayStatus"), restoreDay = el("restoreDay");
  let rows, rangeRequest, example, suggestion, afterDate, previousDay;
  const map = deskMap(pickPoint, chooseShot);
  function clearShots() {
    rangeRequest?.abort();
    rows = null;
    if (example) map.showBlock(null);
    example = suggestion = afterDate = null;
    exclusions.open = false;
    empty.hidden = true;
    dayStatus.textContent = "";
    if (matches.length) {
      map.showShots([],0);
      map.center();
      el("shotList").replaceChildren();
      el("shotTime").textContent = el("shotDetail").textContent = el("frameSite").textContent = "";
      matches = [];
      chosen = undefined;
      draw();
    }
    panel.hidden = true;
    el("toFrame").textContent = "구도 맞추기 →";
    el("ridgeSuggestion").hidden = true;
    alternative = null;
  }
  function controls() {
    const plan = current(), point = points.current;
    const isFuji = point && point.foreground === "mountain" && !point.shape &&
      inFuji(point.latitude,point.longitude);
    const ready = !!data.pack, local = data.available === "file";
    const fileOnly = !ready && local;
    const quick = el("goCalculate");
    const advanced = !!plan?.stars?.length || (plan?.target === "moon" && plan.moonCriterion === "contour");
    const available = !fileOnly && isFuji && !advanced;
    el("fieldDesk").classList.toggle("fileOnly", !available);
    el("calculate").classList.toggle("secondary", !!available);
    quick.dataset.fuji = available ? (empty.hidden && panel.hidden && !waiting ? "fieldActions" : "options") : "";
    quick.textContent = available ? (waiting ? "전경 확인" : !empty.hidden ? "검사 결과" :
      panel.hidden ? "촬영지 찾기" : "후보 보기") : "추정 지도";
    el("calculate").textContent = available ? "카메라 해발을 고정한 추정 지도" : "시간별 촬영지 계산";
    const needs = !ready && !local && data.available !== "cached";
    const fit = plan && fitBody(plan);
    const outside = fit?.outside;
    const invalidLens = el("lensMm").hasAttribute("aria-invalid");
    el("fitBody").hidden = !fit?.offsets;
    el("fitBody").textContent = fit?.recenter ? "전경을 중앙에 놓고 간격 맞추기" :
      outside ? "간격 줄여 화면에 넣기" : "간격 줄여 달 전체 넣기";
    const failed = invalidLens || !plan || !isFuji || !point.active || advanced || outside || !el("conflict").hidden;
    el("lookupElevation").disabled = !isFuji;
    el("fieldLocate").disabled = !isFuji;
    el("pendingChoice").hidden = !waiting || !!pointRequest;
    el("restoreRidge").hidden = !original || waiting || task;
    const inRange = waiting && inFuji(...waiting);
    const needsPack = inRange && !ready && !hasPointTiles();
    el("resolvePoint").hidden = !inRange || !!task;
    el("retryWithPack").hidden = !inRange || ready || !!task || !hasPointTiles();
    el("retryWithPack").textContent = needs ? "전체 자료로 읽기 · 62.3 MB" : "저장한 자료로 읽기";
    el("resolvePoint").textContent = needsPack ? "ZIP으로 표고 읽기" : "표고 다시 읽기";
    el("fieldBrowse").disabled = !!((failed && !inRange) || pointRequest || task || data.busy);
    search.disabled = !!(failed || waiting || pointRequest || task || data.busy);
    stop.hidden = !task;
    otherDay.disabled = !task && search.disabled;
    el("retryAllDirections").disabled = search.disabled;
    el("tryRidge").disabled = search.disabled;
    restoreDay.hidden = !previousDay || !!task || !!waiting;
    if (previousDay) restoreDay.textContent = "원래 날짜로 복귀 · " + previousDay.date;
    if (!empty.hidden) otherDay.textContent = task ? "날짜 검색 취소" :
      suggestion ? suggestion.date + " 촬영지 " + suggestion.count + "곳 보기" :
      afterDate ? "다음 7일 더 찾기" : "이 전경으로 다음 7일 찾기";
    el("fieldDesk").setAttribute("aria-busy", !!(task || pointRequest));
    search.textContent = task ? "검사 중…" : fileOnly ? "ZIP 불러와 촬영지 찾기" :
      needs ? "촬영지 찾기 · 62.3 MB 받기" : "후지산 촬영지 찾기";
    help.textContent = task ? "다른 구도를 선택하면 진행 중인 검색은 취소됩니다." :
      pointRequest ? "선택한 전경의 표고를 확인하고 있습니다." :
      waiting && !inRange ? "자료 범위 안의 전경을 고르거나 원래 전경을 유지하세요." :
      waiting ? "선택한 전경의 표고를 다시 확인하거나 원래 전경을 유지하세요." :
      !el("conflict").hidden ? "다른 탭의 변경 내용을 확인하세요." :
      invalidLens ? "초점거리를 18~600 mm로 입력하세요." :
      !plan ? "입력 오류를 수정하면 촬영지를 찾을 수 있습니다." :
      !isFuji ? "후지산 한 점을 선택하세요. 건물과 선·면은 아래의 상세 설정에서 계산합니다." :
      advanced ? "추가 별과 윤곽 접촉은 후지산 정렬 지도에서 확인하세요." :
      !point.active ? "현재 전경을 체크한 뒤 검색하세요." :
      outside ? "천체가 화각 밖입니다. 간격을 줄이거나 더 짧은 렌즈를 선택하세요." :
      (needs ? "첫 검색은 지도 자료 3.1 MB도 읽습니다. " : "") +
      (fileOnly ? "후지산 원본 ZIP이 필요합니다. " : "") +
      "선택한 전경 · 현지 하루 · 반경 " + plan.radiusKm + " km · 지상 1.6 m";
    if (!failed && !task && !waiting && !pointRequest) {
      if (el("vertical").getAttribute("aria-pressed") === "true") help.textContent += " · 좌우 ±" + plan.toleranceXDeg + "°";
      if (point.direction) help.textContent += " · 방위 " + point.direction.az + "° ±" + point.direction.width + "°";
    }
    if (fit?.tooLarge) help.textContent += " · 달 전체를 담으려면 더 짧은 초점거리를 선택하세요.";
    if (evidence.records.length) help.textContent += " · 현장 근거 " + evidence.records.length + "건 적용";
    el("quickPack").hidden = !fileOnly && !el("quickPack").hasAttribute("data-failed");
  }

  function abort() {
    pointRequest?.abort();
    pointRequest = null;
    abortSearch();
  }
  function abortSearch() {
    if (task) {
      task.abort();
      task = null;
      data.cancel();
      data.connect();
    }
  }
  function indicate(text, error = false) {
    feedback.textContent = text;
    feedback.classList.toggle("error", error);
  }
  function refresh() {
    abortSearch();
    clearShots();
    const point = points.current;
    const plan = current();
    if (previousDay && previousDay.applied !== fields.date.value) previousDay = null;
    const key = point && [point.latitude, point.longitude, point.elevationM, point.foreground, point.id, !!plan].join("/");
    if (key !== currentKey) {
      abort();
      waiting = original = previousDay = null;
      currentKey = key;
      map.showTarget(point?.foreground === "mountain" ? point : null, true);
      lastPoint = point && { ...point };
      prepareSketch(plan, data.pack, transfer, () => draw(chosen));
    }
    el("fieldSubject").textContent = (point?.name || (point ? "전경" : "")) +
      (point?.source?.startsWith("후지산 DEM") ? " · " + point.source.slice(4) : point ? " · " + point.source : "");
    info.textContent = !point ? "전경을 추가하세요" : !inFuji(point.latitude,point.longitude) ?
      "후지산 자료 범위 밖" : coords(point.latitude,point.longitude);
    if (point && inFuji(point.latitude,point.longitude)) {
      const altitude = document.createElement("span");
      altitude.textContent = " · " + point.elevationM + " m";
      info.append(altitude);
    }
    if (!waiting) indicate("");
    controls();
  }
  function pointLocked() {
    const p = points.current;
    if (p?.foreground === "mountain" && !p.shape || !p && !el("addPoint").disabled) return false;
    indicate(p ? "선·면과 건물은 그대로 둡니다. 산 전경을 선택하거나 상단의 ‘새 계획’을 누르세요." :
      "전경 편집에서 한 점을 추가하세요.", true);
    return true;
  }
  async function pickPoint(lat, lon, confirm = false) {
    if (pointLocked()) return;
    // 후보를 살피다 누른 경우에는 확정할 때까지 현재 촬영지를 보존한다.
    if (confirm) {
      showCoordinates([lat,lon]);
      return;
    }
    abort();
    clearShots();
    waiting = [lat, lon];
    if (!inFuji(lat,lon)) {
      map.showTarget(lastPoint);
      indicate("자료 범위 밖입니다. ‘전체’에서 후지산 구역을 확인하고 다시 누르세요.", true);
      controls();
      return;
    }
    const req = pointRequest = new AbortController();
    map.showTarget({latitude:lat,longitude:lon}, true, true);
    indicate("표고 확인 중 · " + coords(lat,lon));
    controls();
    try {
      await data.ready;
      if (req.signal.aborted) return;
      const point = await readFujiPoint(lat,lon,data.pack,req.signal);
      if (req.signal.aborted) return;
      pointRequest = null;
      waiting = null;
      closeCoordinates();
      currentKey = null;
      points.setPoint(point);
      indicate("전경을 선택했습니다. " + (points.current.active ?
        "천체를 원하는 위치로 끌고 촬영지를 찾으세요." : "이 전경을 사용하려면 이름 옆을 체크하세요."));
    } catch (error) {
      if (!req.signal.aborted) {
        map.showTarget(lastPoint);
        indicate(error.message + " 기존 전경을 사용 중입니다.", true);
      }
    } finally {
      if (pointRequest === req) pointRequest = null;
      controls();
    }
  }
  async function showTime(shot) {
    rangeRequest?.abort();
    const controller = rangeRequest = new AbortController();
    const time = el("shotTime");
    time.textContent = shot.label + " · 앞뒤 시각 확인 중";
    try {
      const plan = {...current(), ...points.current, demSurface:true};
      const span = await shotWindow(plan,shot,rows,controller.signal,evidence.records);
      if (!controller.signal.aborted) time.textContent = "촬영지 " + (matches.indexOf(shot)+1) +
        " · 일치 " + span.label + (span.start === span.end ? " (1분 표본)" : " · 선택 " + shot.label);
    } catch {
      if (!controller.signal.aborted) time.textContent = shot.label + " 일치 · 앞뒤 시각 미확인";
    }
  }
  function revealTime() {
    const strip = el("shotList");
    if (!strip.clientWidth || !chosen) return;
    const width = strip.clientWidth;
    const step = parseFloat(getComputedStyle(strip).fontSize)*6.9;
    const count = Math.max(1,Math.floor((width+6)/(step+6)));
    const size = (width+6)/count;
    strip.style.setProperty("--shot-width", size-6 + "px");
    strip.scrollLeft = Math.max(0,matches.indexOf(chosen)-Math.floor(count/2))*size;
  }
  new ResizeObserver(revealTime).observe(el("shotList"));
  function chooseShot(index, fit = false) {
    if (!matches[index]) return;
    closeCoordinates();
    chosen = matches[index];
    el("frameBack").disabled = el("shotBack").disabled = index === 0;
    el("frameForward").disabled = el("shotForward").disabled = index === matches.length - 1;
    el("frameSite").textContent = "촬영지 " + (index+1) + " / " + matches.length + " · " + chosen.label;
    map.showShots(matches,index,fit);
    for (const [i,button] of [...el("shotList").children].entries()) {
      button.setAttribute("aria-pressed", i === index);
    }
    revealTime();
    const {site, light, partial, answer, guide} = chosen;
    showTime(chosen);
    const access = accessAt(evidence.records,chosen.ll,chosen.time);
    const warning = current()?.target === "M31" && light !== "밤" ? " · 하늘이 밝아 M31 관측이 어렵습니다" : "";
    el("shotDetail").textContent = light + warning + " · " + coords(site.lat,site.lon) +
      " · 촬영 방위 " + (+site.az.toFixed(2) % 360) + "° · 전경까지 " + metric(site.distance) + " · 오차 " + (answer.error < .0005 ? "0.001° 미만" : answer.error.toFixed(3) + "°") +
      (partial ? " · 원거리 미확인" : " · 지형·건물 통과") + " · " + roadLabel(guide) + " · " + (access.label || "출입 미확인");
    draw(chosen);
  }
  function showResult(result) {
    const {stats} = result;
    const excluded = [stats.water && "지도상 수면 " + stats.water + "건 제외",
      stats.excluded && "출입 제한 " + stats.excluded + "건 제외"].filter(Boolean).join(" · ");
    rows = result.rows;
    matches = result.matches;
    if (!matches.length) {
      const {foreground, sky, building, heights, coverage, unknown} = result.reasons;
      const causes = [
        [foreground,"지형에 의한 전경 가림"], [sky,"지형에 의한 천체 가림"], [building,"건물 가림"],
        [heights,"건물 높이 누락"], [coverage,"건물 자료 구역 밖"], [unknown,"자료 부족"],
        [stats.direction,"촬영 방향 밖"], [stats.outside,"구도·조건 밖"], [stats.water,"지도상 수면"], [stats.excluded,"출입 제한"],
      ].filter(([count]) => count).sort((a,b) => b[0]-a[0]);
      const why = causes.length ? causes[0][1] + " " + causes[0][0] + "건" :
        "자료 범위에서 이 구도와 만나는 지점을 찾지 못했습니다.";
      const restricted = stats.excluded && causes[0]?.[1] !== "출입 제한";
      indicate(fields.date.value + " · 촬영지 0곳 · " + why + (restricted ? " · 출입 제한 " + stats.excluded + "건 제외" : ""));
      empty.hidden = false;
      el("retryAllDirections").hidden = !points.current?.direction;
      exclusions.hidden = !stats.tested;
      example = result.example;
      el("exclusionTitle").textContent = "검사 " + stats.tested + "건의 제외 사유" + (example ? "와 가림 지도" : "");
      el("exclusionReasons").textContent = causes.map(([n,text]) => text + " " + n + "건").join(" · ");
      el("sightExample").hidden = !example;
      if (example) el("sightExample").textContent = example.label + "에 갈색 검사점에서 바라보면 " +
        "전경 앞 " + metric(example.distance) + " 지점의 지형(해발 " + example.elevationM + " m)이 시야를 가립니다.";

      if (result.alternative) {
        alternative = result.alternative.point;
        el("ridgeReason").textContent = "전경을 바꾸려면 앞 능선을 선택하세요. 현재 전경에서 " +
          metric(result.alternative.distance) + " · 해발 " + alternative.elevationM + " m";
        el("ridgeSuggestion").hidden = false;
      }
      return;
    }
    const first = matches[0];
    matches.sort((a,b) => a.best - b.best);
    panel.hidden = false;
    el("toFrame").textContent = "선택 구도 보기 ↓";
    el("shotList").replaceChildren(...matches.map(({label},i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = (i+1) + " · " + label;
      button.onclick = () => chooseShot(i);
      return button;
    }));
    indicate((previousDay ? fields.date.value + " · " : "") + "시각을 고르고 ‘촬영지 시점’으로 비교하세요. 125 m 안의 후보는 묶었습니다." +
      (excluded ? " " + excluded : ""));
    chooseShot(matches.indexOf(first),true);
  }

  async function run(zip) {
    if (task || pointRequest || !points.current || !el("conflict").hidden || !waiting && !current()) return;
    if (!waiting && search.disabled) return;
    if (!zip && !data.pack && data.available === "file") {
      file.click();
      return;
    }
    // 자료를 받는 사이 보관함이나 장비로 이동했다면 결과가 초점을 빼앗지 않는다.
    const trigger = document.activeElement;
    const follow = () => document.activeElement === document.body || document.activeElement === trigger;
    clearShots();
    const request = task = new AbortController();
    const { signal } = request;
    controls();
    const report = text => {
      if (!signal.aborted) {
        indicate(text);
        help.textContent = text;
      }
    };
    try {
      if (!data.pack || zip) {
        data.watch(report);
        await (zip ? data.importFile(zip) : data.activate());
        signal.throwIfAborted();
        data.connect();
        if (!data.pack) {
          el("quickPack").setAttribute("data-failed","");
          throw new Error(el("packStatus").textContent || "후지산 자료를 확인하세요.");
        }
        el("quickPack").removeAttribute("data-failed");
      }
      if (waiting) {
        task = null;
        return await pickPoint(...waiting);
      }
      const plan = { ...current(), ...points.current };
      prepareSketch(plan, data.pack, transfer, () => draw(chosen));
      report("수면과 길 확인 중");
      const ground = await loadGround(signal);
      const answer = await findFujiShots({
        plan, pack:data.pack, signal, ground, evidence:evidence.records,
        progress: (name,done,total) => report(name + " " + done + "/" + total),
      });
      signal.throwIfAborted();
      showResult(answer);
      const area = el("options").getBoundingClientRect();
      if (follow() && (area.top < -100 || area.top >= innerHeight)) jumpTo("options");
    } catch (error) {
      if (!signal.aborted) {
        indicate(error.message || "계산하지 못했습니다. 자료와 조건을 확인하세요.", true);
        if (follow() && el("options").getBoundingClientRect().bottom < 110) jumpTo("options");
      }
    } finally {
      if (task === request) {
        data.connect();
        task = null;
      }
      controls();
    }
  }

  exclusions.ontoggle = () => {
    if (!example) return;
    map.showBlock(exclusions.open ? example : null);
    if (exclusions.open && el("fieldMap").getBoundingClientRect().top < 0) jumpTo("options");
  };

  function applyDay(date, occurrence = "") {
    fields.date.value = date;
    fields.startOccurrence.value = occurrence;
    form.dispatchEvent(new Event("input",{ bubbles:true }));
    if (!search.disabled) run();
  }

  restoreDay.onclick = () => {
    if (!task && previousDay) applyDay(previousDay.date,previousDay.occurrence);
  };
  el("retryAllDirections").onclick = () => {
    if (task || empty.hidden || !points.current?.direction) return;
    points.setDirection();
    if (!search.disabled) run();
  };
  otherDay.onclick = async () => {
    if (empty.hidden) return;
    if (task) return stop.click();
    if (search.disabled || !data.pack) return;
    if (suggestion) {
      previousDay = { date:fields.date.value, occurrence:fields.startOccurrence.value, applied:suggestion.date };
      applyDay(suggestion.date);
      return;
    }
    const plan = { ...current(), ...points.current };
    const request = task = new AbortController();
    const {signal} = request;
    controls();
    dayStatus.textContent = "전경과 구도를 유지하고 다음 날짜를 확인합니다.";
    try {
      const ground = await loadGround(signal);
      const result = await nextFujiDay({
        plan, after:afterDate || plan.date, pack:data.pack, signal, ground, evidence:evidence.records,
        progress(date,day) { dayStatus.textContent = date + " 검사 중 · " + day + "/7일"; },
      });
      signal.throwIfAborted();
      if (result.count) {
        suggestion = result;
        dayStatus.textContent = "추천 시각 " + result.label + " · 눌러서 날짜를 바꾸세요.";
      } else {
        afterDate = result.date;
        dayStatus.textContent = result.date + "까지 일치한 표본이 없습니다.";
      }
    } catch (error) {
      if (!signal.aborted) dayStatus.textContent = error.message || "다른 날짜를 검사하지 못했습니다.";
    } finally {
      if (task === request) {
        task = null;
        controls();
      }
    }
  };

  setupZoom(form, controls);
  form.addEventListener("planchange", refresh);
  el("toFrame").onclick = () => jumpTo("frameBlock");
  el("adjustFrame").onclick = () => jumpTo("precisionBlock");
  el("tryRidge").onclick = () => {
    if (!alternative || pointLocked()) return;
    const before = original ?? {...points.current};
    points.setPoint(alternative);
    original = before;
    controls();
    if (!search.disabled) run();
  };
  el("restoreRidge").onclick = () => {
    if (!original || pointLocked()) return;
    const {latitude, longitude, elevationM, name, source} = original;
    points.setPoint({ latitude, longitude, elevationM, name, source, foreground:"mountain" });
    map.center();
  };
  el("frameBack").onclick = el("shotBack").onclick = () => chooseShot(matches.indexOf(chosen)-1);
  el("frameForward").onclick = el("shotForward").onclick = () => chooseShot(matches.indexOf(chosen)+1);
  el("repick").onclick = () => {
    closeCoordinates();
    clearShots();
    indicate("");
    controls();
    jumpTo("options");
  };
  el("openShot").onclick = () => {
    if (chosen && current()) open(chosen);
  };
  function closeCoordinates() {
    el("fieldInput").hidden = true;
    el("fieldCoord").setAttribute("aria-expanded","false");
  }
  function showCoordinates(pair) {
    const p = points.current;
    el("fieldInput").hidden = false;
    el("fieldCoord").setAttribute("aria-expanded","true");
    el("fieldApply").textContent = chosen ? "새 전경으로 선택" : "선택";
    el("fieldPair").value = (pair ?? (p ? [p.latitude,p.longitude] : [])).join(", ");
    if (!pair) el("fieldPair").select();
    el("fieldInput").scrollIntoView({block:"nearest"});
  }
  el("fieldCoord").onclick = () => el("fieldInput").hidden ? showCoordinates() : closeCoordinates();
  el("dismissPair").onclick = closeCoordinates;
  el("fieldPair").oninput = () => {
    if (pointRequest) {
      abort();
      waiting = null;
      map.showTarget(lastPoint);
      indicate("");
      controls();
    }
  };
  el("fieldPair").onkeydown = e => {
    if (e.key === "Enter") {
      e.preventDefault();
      el("fieldApply").click();
    } else if (e.key === "Escape") el("fieldCoord").click();
  };
  el("fieldApply").onclick = () => {
    const values = el("fieldPair").value.replaceAll("°","").trim().split(/\s*,\s*|\s+/);
    if (values.length!==2 || values.some(n => !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(n))) {
      indicate("위도와 경도를 순서대로 입력하세요. 예시 35.360738, 138.727373", true);
      return;
    }
    pickPoint(...values.map(Number));
  };
  form.addEventListener("change", event => {
    if (![fields.latitude, fields.longitude].includes(event.target)) return;
    if (!hasPointTiles() && !data.pack || fields.foreground.value !== "mountain" || points.current?.shape) return;
    const lat = fields.latitude.valueAsNumber, lon = fields.longitude.valueAsNumber;
    if (inFuji(lat,lon)) pickPoint(lat,lon);
  });
  el("lookupElevation").onclick = () => {
    jumpTo("options");
    pickPoint(fields.latitude.valueAsNumber, fields.longitude.valueAsNumber);
  };
  el("cancelPoint").onclick = () => {
    abort();
    waiting = null;
    map.showTarget(lastPoint,true);
    indicate("");
    controls();
  };
  el("retryWithPack").onclick = () => {
    if (waiting && inFuji(...waiting)) run();
  };
  el("resolvePoint").onclick = () => {
    if (!waiting) return;
    if (hasPointTiles() || data.pack) pickPoint(...waiting);
    else run();
  };
  search.onclick = () => run();
  el("fieldBrowse").onclick = () => file.click();
  el("fieldDownload").href = fujiRelease.url;
  file.onchange = () => {
    const zip = file.files[0];
    file.value = "";
    if (zip) run(zip);
  };
  stop.onclick = () => {
    abort();
    if (!empty.hidden) dayStatus.textContent = "날짜 검색을 취소했습니다. 처음 계획을 유지합니다.";
    else indicate("검색을 취소했습니다. 선택한 전경과 구도는 유지됩니다.");
    controls();
  };
  window.addEventListener("pagehide", () => { abort(); rangeRequest?.abort(); });
  window.addEventListener("pageshow", controls);
  el("summitPicker").addEventListener("close",controls);
  new MutationObserver(() => {
    if (el("editor").hidden) abort();
    else {
      if (!data.pack) clearShots();
      controls();
    }
  }).observe(el("editor"), {attributes:true,attributeFilter:["hidden"]});
  refresh();
  data.ready.then(controls);
}
