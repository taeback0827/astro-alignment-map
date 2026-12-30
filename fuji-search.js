import { accessAt } from "./access.js";
import { groundAt } from "./fuji-ground.js";
import { alignment, blockingCell, moonTarget, terrain, viewpoint } from "./alignment.js";
import { centerLimits, createSearch, displacement, foregroundAngles, inDirection, localMinutes, minCandidateAltitude, minuteIndex, targetError } from "./alignment.mjs";
import { fujiVerdict } from "./fuji-data.js";
import { rankShot, shotOrder } from "./shot-search.js";

// 배포본 v1.0.0의 폐구간. 타일 모서리의 여백을 자료 범위로 오인하지 않는다.
export const fujiBounds = [
  [138.55, 35.31, 138.80, 35.40],
  [138.67, 35.30, 138.82, 35.55],
  [138.66, 35.30, 138.945, 35.46],
  [138.53, 35.17, 138.76, 35.38],
];
export const inFuji = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) &&
  fujiBounds.some(([w, s, e, n]) => w <= lon && lon <= e && s <= lat && lat <= n);

export function demPoint(latitude, longitude, elevationM, source) {
  if (!inFuji(latitude, longitude) || !Number.isFinite(elevationM) ||
      !["DEM5A", "DEM10B"].includes(source)) return null;
  return { latitude, longitude, elevationM, foreground: "mountain", source: "후지산 " + source };
}

// 역산 고도는 탐색용. 시선과 화각은 실제 지면 해발과 삼각대 높이로 다시 계산한다.
const tripodM = 1.6;
const breathe = () => new Promise(resolve => setTimeout(resolve, 0));
const within = ([a, b]) => inFuji(a, b);
const pointAt = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

async function settle(height, evaluate, signal) {
  let value;
  do {
    signal.throwIfAborted();
    value = evaluate();
  } while (await height.load());
  return value;
}

function layers(plan) {
  const top = Math.min(3800, plan.elevationM);
  const step = Math.max(10, Math.min(100, top / 20));
  const result = [];
  for (let eye = 0; eye < top; eye += step) {
    // 방위 제한은 가상의 고도가 아닌 실제 지면과 만나는 지점에서 판정한다.
    const model = createSearch({ ...plan, cameraM: eye, mode: "center", direction: undefined, dateDirection: undefined });
    result.push({ eye, model });
  }
  if (!result.length) throw new Error("전경보다 낮은 촬영지를 탐색할 수 없습니다. 기준점 해발을 확인하세요.");
  return result;
}

// 한 시각의 전경 뒤쪽 광선을 여러 카메라 해발에서 역산한다.
// 지면을 관통한 구간은 각각 좁혀 같은 방향의 산등성이 여러 개도 검사한다.
function intersections(line, height, tolerance) {
  const result = [];
  let previous;
  for (const p of line) {
    const delta = height(...p.ll) + tripodM - p.eye;
    if (!Number.isFinite(delta)) {
      previous = null;
      continue;
    }
    const sample = { ...p, delta };
    if (Math.abs(delta) <= tolerance * p.metres) result.push(sample);
    if (previous && previous.delta * delta < 0) {
      let a = previous, b = sample;
      let best = Math.abs(delta) < Math.abs(a.delta) ? b : a;
      for (let i = 0; i < 7; i++) {
        const t = Math.min(.85, Math.max(.15, a.delta / (a.delta - b.delta)));
        const ll = pointAt(a.ll, b.ll, t);
        const eye = a.eye + (b.eye - a.eye) * t;
        const diff = height(...ll) + tripodM - eye;
        if (!Number.isFinite(diff)) break;
        const mid = { ll, eye, delta: diff, metres: a.metres + (b.metres - a.metres) * t };
        if (Math.abs(diff) < Math.abs(best.delta)) best = mid;
        if (Math.abs(diff) < .05) break;
        if (diff * a.delta > 0) a = mid;
        else b = mid;
      }
      result.push(best);
    }
    previous = sample;
  }
  return result;
}

export function separateShots(matches, gap = 125, precise = false) {
  // 일직선 검색은 같은 통과 등급에서 0.001° 단위의 구도 오차를 먼저 비교한다.
  const road = shot => shot.guide?.roadM ?? Infinity;
  const error = shot => precise ? Math.floor(shot.error * 1000) : 0;
  const sorted = [...matches].sort((a,b) => a.rank-b.rank || error(a)-error(b) || road(a)-road(b) || shotOrder(a,b));
  const shown = [];
  for (const shot of sorted) {
    if (shown.every(p => displacement(p.ll, shot.ll).metres >= gap)) shown.push(shot);
  }
  return shown;
}

// 전경 자체가 가려진 경우에만, 같은 촬영지에서 보이는 앞 능선의 다른 칸을 제안한다.
// 원안의 좌표나 일치 판정을 바꾸지 않는다. 사용자가 고르면 처음부터 재검색한다.
async function visibleRidge(plan, blocked, height, signal) {
  const possible = new Map();
  for (const { site } of blocked) {
    const cell = blockingCell(site);
    if (!cell) continue;
    const {latitude, longitude} = cell;
    const ll = [latitude,longitude];
    const key = height.cellAt(...ll);
    const distance = displacement([plan.latitude,plan.longitude],ll).metres;
    if (key === site.targetCell || distance > 1500 || possible.has(key)) continue;
    const point = demPoint(...ll,height(...ll),height.sourceAt(...ll));
    if (point && point.elevationM > site.eye) possible.set(key,{point, distance, site});
  }
  for (const {point, distance, site} of [...possible.values()].sort((a,b) => a.distance-b.distance).slice(0,16)) {
    const view = await settle(height, () =>
      viewpoint({...plan, ...point},site.lat,site.lon,height,tripodM), signal);
    if (view.foreground === "통과") return {point, distance};
  }
}

// 제외된 한 시선만 설명에 사용한다. 촬영지와 전경에서 구별되는 중간 가림을 우선한다.
function exampleBlock(blocked, plan, ground, evidence) {
  let best, score = 0;
  for (const { site, time, label } of blocked) {
    const from = [site.lat,site.lon];
    const ratio = site.trace.blocker / site.distance;
    const margin = Math.min(ratio, 1-ratio);
    if (!(margin > Math.max(.1, score)) || site.distance < 150 ||
        accessAt(evidence,from,time).excluded || groundAt(ground,from)?.water) continue;
    const cell = blockingCell(site);
    if (!cell || !inFuji(cell.latitude,cell.longitude)) continue;
    const at = [cell.latitude,cell.longitude];
    const elevationM = site.height(...at);
    if (!Number.isFinite(elevationM)) continue;
    score = margin;
    best = { from, at, elevationM, label, distance:displacement(at,[plan.latitude,plan.longitude]).metres };
  }
  return best;
}

export async function findFujiShots({ plan, pack, signal, progress = () => {}, evidence = [], ground, explain = true }) {
  signal.throwIfAborted();
  if (!pack) throw new Error("후지산 지형과 건물 자료를 준비하세요.");
  if (!inFuji(plan.latitude, plan.longitude) || plan.foreground !== "mountain" || plan.shape)
    throw new Error("후지산 자료 안에서 산의 한 점을 지정하세요.");
  if (plan.moonCriterion === "contour" && plan.target === "moon" || plan.stars?.length)
    throw new Error("윤곽 접촉과 여러 별은 후지산 정렬 지도에서 검사하세요.");
  const rows = localMinutes(plan.date, plan.timeZone);
  const start = minuteIndex(rows, plan);
  const scope = { ...plan, demSurface: true };
  const strata = layers(scope);
  const height = await terrain(plan.latitude, plan.longitude, { pack, signal });
  const z = height(plan.latitude, plan.longitude);
  if (!Number.isFinite(z)) throw new Error("선택한 전경의 표고가 없습니다. 다른 지점을 선택하세요.");
  if (plan.source?.startsWith("후지산 DEM") && (z !== plan.elevationM ||
      "후지산 " + height.sourceAt(plan.latitude, plan.longitude) !== plan.source))
    throw new Error("좌표와 지형 자료의 높이가 다릅니다. 지도에서 전경을 다시 선택하세요.");
  const tol = centerLimits(plan);
  const tolerance = Math.tan(Math.min(tol.y, 5) * Math.PI / 180);
  const stats = { rays: 0, tested: 0, blocked: 0, missing: 0, outside: 0, direction: 0, excluded: 0, water: 0 };
  const matches = [], blocked = [];
  const reasons = { foreground:0, sky:0, building:0, heights:0, coverage:0, unknown:0 };
  let last = performance.now();
  const step = async (phase, done, total) => {
    signal.throwIfAborted();
    if (performance.now() - last < 35 && done < total) return;
    progress(phase, done, total);
    await breathe();
    signal.throwIfAborted();
    last = performance.now();
  };
  const fringe = Math.min(.5,tol.x * .75);
  async function sample(shift) {
    const rays = [];
    for (let i = 0; i < rows.length; ++i) {
      const minute = (i + start) % rows.length;
      const sky = strata[0].model.sky(rows[minute].time);
      if (sky.altitude >= minCandidateAltitude) {
        const { x, y } = plan.target !== "moon" ? { x: plan.offsetXDeg, y: plan.offsetYDeg } :
          plan.moonCriterion === "disk" ? { x: 0, y: 0 } :
          moonTarget(plan, Math.asin(1737400 / sky.distance) * 180 / Math.PI);
        const line = [];
        for (const { eye, model } of strata) {
          const p = model.solve(sky, x + shift, y);
          if (!p || !within(p.ll)) continue;
          height(...p.ll);
          line.push({ ll: p.ll, metres: p.metres, eye });
        }
        if (line.length) rays.push({ line, minute });
      }
      await step("하루 동안의 구도 역산", i + 1, rows.length);
    }
    stats.rays += rays.length;
    progress("촬영지 표고 확인", 0, rays.length);
    const candidates = await settle(height, () => rays.flatMap(({ line, minute }) => {
      const points = intersections(line, height, tolerance);
      const seen = new Set();
      return points.filter(p => {
        const key = height.cellAt(...p.ll);
        if (!within(p.ll) || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).map(({ ll }) => ({ ll, minute }));
    }), signal);
    for (const [index, item] of candidates.entries()) {
      const { ll, minute } = item;
      const { time, label } = rows[minute];
      if (plan.direction || plan.dateDirection) {
        const { bearing } = foregroundAngles(plan, ...ll, height(...ll) + tripodM);
        if (!inDirection(bearing, plan.direction, plan.dateDirection)) {
          stats.tested++;
          stats.direction++;
          await step("촬영 방향 확인", index+1, candidates.length);
          continue;
        }
      }
      const { site, answer } = await settle(height, () => {
        const site = viewpoint(scope, ...ll, height, tripodM);
        const answer = alignment(scope, site, time);
        return { site, answer };
      }, signal);
      const [, state, why] = fujiVerdict(site, answer);
      stats.tested++;
      const shot = rankShot(scope, site, time, evidence, state, answer.error);
      if (shot) {
        const guide = groundAt(ground,ll);
        if (guide?.water) stats.water++;
        else matches.push({ ...shot, guide, ll, best: minute, label, time, site, answer, index });
      } else if (state === "blocked" || state === "building") {
        if (site.trace?.state === "가림") {
          if (explain) blocked.push({site,time,label});
          reasons.foreground++;
        } else if (state === "building") reasons.building++;
        else reasons.sky++;
        stats.blocked++;
      } else if (state === "missing") {
        stats.missing++;
        if (why.endsWith("높이 누락")) reasons.heights++;
        else if (why.endsWith("건물 구역 밖")) reasons.coverage++;
        else reasons.unknown++;
      } else if (answer.state === "방향 불일치") stats.direction++;
      else if (["partial","passed"].includes(state)) stats.excluded++;
      else stats.outside++;
      await step("지형과 건물 가림 확인", index+1, candidates.length);
    }
  }
  await sample(0);
  if (!matches.length && fringe > 0) {
    stats.expanded = true;
    await sample(-fringe);
    await sample(fringe);
  }
  const empty = explain && !matches.length;
  const example = empty ? exampleBlock(blocked,scope,ground,evidence) : undefined;
  const alternative = empty ? await visibleRidge(scope,blocked,height,signal) : undefined;
  const precise = plan.offsetXDeg === 0 && tol.x <= .001;
  return { matches: separateShots(matches,125,precise), stats, reasons, example, alternative, rows };
}

// 현지 달력의 다음 날부터 최대 일주일. 한 번에 하루만 계산하고 계획 변경은 호출자가 결정한다.
export async function nextFujiDay({ plan, after = plan.date, signal, progress = () => {}, ...options }) {
  const start = Date.parse(after+"T00:00:00Z");
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0,10) !== after || after < plan.date)
    throw new Error("검색할 날짜를 확인하세요.");
  let date;
  for (let day=1; day<=7; day++) {
    signal.throwIfAborted();
    date = new Date(start+day*86400000).toISOString().split("T")[0];
    if (date.length !== 10) throw new Error("검색 가능한 마지막 날짜입니다.");
    const next = { ...plan, date, startOccurrence:"" };
    const problem = targetError(next);
    if (problem) throw new Error(problem);
    progress(date,day);
    const {matches} = await findFujiShots({ ...options, plan:next, signal, explain:false });
    signal.throwIfAborted();
    if (matches.length) return { date, count:matches.length, label:matches[0].label };
  }
  return { date, count:0 };
}

// 같은 지점의 앞뒤 분을 별도로 재검사한다. 다른 촬영지의 시각을 이어 붙이지 않는다.
export async function shotWindow(plan, shot, rows, signal, evidence = []) {
  const {site, best, partial} = shot;
  const required = partial ? "partial" : "passed";
  let last = performance.now();
  async function edge(step) {
    let minute = best;
    while (rows[minute + step]) {
      const row = rows[minute + step];
      const access = accessAt(evidence, shot.ll, row.time);
      if (access.excluded || !!access.open !== !!shot.open) break;
      const answer = await settle(site.height, () => alignment(plan,site,row.time), signal);
      if (fujiVerdict(site,answer)[1] !== required) break;
      minute += step;
      if (performance.now()-last > 30) {
        await breathe();
        signal.throwIfAborted();
        last = performance.now();
      }
    }
    return minute;
  }
  const start = await edge(-1), end = await edge(1);
  return {start, end, label:start === end ? shot.label : rows[start].label + "–" + rows[end].label};
}
