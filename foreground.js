import { alignment, skyPosition, viewpoint } from "./alignment.js";
import { centerLimits, foregroundAngles } from "./alignment.mjs";
import { interiorFractions } from "./ridge.js";
import { buildings, courtyardBlocks, localPoint, obstruction, skyObstruction } from "./roof.js";
import { pathsOf, edgesOf, edgeFor, eligibleVertex, containsEligible, pointPathStart } from "./regions.js";

const rad = Math.PI / 180;

export function segmentPoint({ vertices, source }, start, end, ratio, height) {
  const a = vertices[Math.min(start, end)], b = vertices[Math.max(start, end)];
  const t = start < end ? ratio : 1 - ratio;
  const mix = i => (1 - t) * a[i] + t * b[i];
  const lat = mix(0), lon = mix(1);
  const z = source === "dem" ? height(lat, lon)
    : t === 0 ? a[2] : t === 1 ? b[2]
    : Number.isFinite(a[2]) && Number.isFinite(b[2]) ? mix(2) : null;
  return { start, end, ratio, source, point: [lat, lon, Number.isFinite(z) ? z : null] };
}

function pathAt(paths, index) {
  return paths.find(path => index >= path.start && index < path.end);
}

function ownerOf(paths, path) {
  const index = paths.indexOf(path);
  if (path.role !== "hole") return index;
  for (let i = index - 1; i >= 0; i--) if (paths[i].role !== "hole") return i;
  return -1;
}

function clipInterval(intervals, [h0, h1]) {
  const result = [];
  for (const [a, b] of intervals) {
    if (h1.depth <= a.depth || h0.depth >= b.depth) { result.push([a, b]); continue; }
    if (h0.depth > a.depth) result.push([a, h0]);
    if (h1.depth < b.depth) result.push([h1, b]);
  }
  return result;
}

export function profile(plan, camera, height, blocks = buildings) {
  const { shape } = plan;
  const { lat, lon } = camera;
  const roof = plan.foreground === "building";
  const origin = roof && localPoint(lat, lon);
  const physical = roof && !height.delft ? courtyardBlocks(shape, blocks) : blocks;
  const paths = pathsOf(shape);
  const edgeList = edgesOf(shape);
  const segment = shape.rule === "segment" && shape.segment;
  const pin = segment ? segment.point : shape.index === -1 && shape.pin;
  const selected = segment || shape.rule === "fixed" ? pin || shape.vertices[shape.index] : null;
  const missing = { lat, lon, ground: camera.ground, tripodM: camera.tripodM, eye: camera.eye, foreground: "자료 부족" };
  let selectionOk = true;
  if (shape.rule === "fixed" || shape.rule === "segment") {
    if (shape.needsReselection || !selected) selectionOk = false;
    else if (segment) {
      const edge = edgeFor(shape, segment.start, segment.end);
      selectionOk = edge && !edge.excluded && containsEligible(shape, selected);
    }
    else if (shape.index === -1) selectionOk = containsEligible(shape, selected);
    else selectionOk = eligibleVertex(shape, shape.index);
  }
  if (!selectionOk) {
    return { columns: [], anchors: [{ ...missing, needsReselection: true,
      selection: segment ? "segment" : shape.index }] };
  }
  const north = ((selected?.[0] ?? plan.latitude) - lat) * 111195;
  const east = ((selected?.[1] ?? plan.longitude) - lon) * 111195 * Math.cos(lat * rad);
  const angle = Math.atan2(east, north);
  const sin = Math.sin(angle), cos = Math.cos(angle);
  function project([latitude, longitude, z], index) {
    const x = (longitude - lon) * 111195 * Math.cos(lat * rad);
    const y = (latitude - lat) * 111195;
    const depth = x * sin + y * cos;
    const offset = x * cos - y * sin;
    const lateral = selected && Math.abs(offset) < 1e-8 ? 0 : offset;
    return { latitude, longitude, z, index, depth, lateral, u: lateral / depth };
  }
  const vertices = shape.vertices.map(project);
  const fixedPin = selected && pin && project(pin, -1);
  const fixedPath = fixedPin && pathAt(paths, segment ? segment.start : pointPathStart(shape, pin));
  const front = vertices.filter(v => v.depth > 0 && Number.isFinite(v.u));
  if (fixedPin?.depth > 0) front.push(fixedPin);
  if (vertices.length < (shape.type === "area" ? 3 : shape.type === "point" ? 1 : 2) ||
      !front.length || (!selected && front.length !== vertices.length)) {
    return { columns: [], anchors: [missing] };
  }
  const area = shape.type === "area";
  function interpolate(a, b, t) {
    return {
      latitude: a.latitude + t * (b.latitude - a.latitude),
      longitude: a.longitude + t * (b.longitude - a.longitude),
      depth: a.depth + t * (b.depth - a.depth),
      z: Number.isFinite(a.z) && Number.isFinite(b.z) ? a.z + t * (b.z - a.z) : null,
    };
  }
  function elevation(point) {
    const correction = shape.vertexData?.[point.index]?.correction;
    return shape.source === "dem" && !correction && !(segment && point.index === -1 && height.zoom !== 15)
      ? height(point.latitude, point.longitude) : point.z;
  }
  function sample(point, blocker) {
    const { latitude, longitude } = point;
    const correction = shape.vertexData?.[point.index]?.correction;
    const elevationM = elevation(point);
    const eligible = point.eligible !== false;
    if (!Number.isFinite(elevationM)) return { ...missing, eligible, point: { ...point, z: null } };
    const site = viewpoint({ ...plan, latitude, longitude, elevationM }, lat, lon, height, camera.tripodM, camera.errorM, blocker);
    if (!site) return null;
    site.point = { ...point, z: elevationM };
    site.eligible = eligible;
    if (!eligible) site.physicalOnly = true;
    site.heightErrorM = correction?.errorM ?? shape.errorM;
    if (!site.observer || !roof || site.scene) {
      if (site.heightErrorM > 0) site.uncertain = true;
      return site;
    }
    const xy = localPoint(latitude, longitude);
    const target = blocks.flatMap(b => b.ring).find(([x, y]) => Math.hypot(x - xy[0], y - xy[1]) < 0.001);
    const [x, y] = target ?? xy;
    const roofPoint = [x, y, elevationM];
    const wall = obstruction(origin, site.eye, roofPoint, physical, 0.001);
    const terrain = height.roofSight?.(origin, roofPoint, site.eye);
    const reasons = [wall, terrain].filter(Boolean);
    const state = text => text.includes("가림") ? "가림" : text.startsWith("자료") ? "자료 부족" : "통과";
    const reason = reasons.filter(r => state(r) === "가림").join(" · ") ||
      reasons.find(r => state(r) === "자료 부족") || reasons.join(" · ");
    site.foreground = state(reason);
    site.trace = { state: site.foreground, reason, lastM: site.distance };
    site.uncertain = site.heightErrorM > 0;
    site.buildingTrace = (az, alt, limit, contact) => {
      const reason = skyObstruction(origin, site.eye, az, alt, physical, limit, contact ? roofPoint : undefined);
      return { state: state(reason), reason, lastM: limit };
    };
    return site;
  }
  const left = Math.min(...front.map(v => v.u)), right = Math.max(...front.map(v => v.u));
  const at = percent => percent === 100 ? right : left + (right - left) * percent / 100;
  const requested = at(shape.percent);
  const positions = new Set(front.map(v => v.u));
  if (shape.rule !== "any") positions.add(requested);
  for (let i = 1; i < 48; i++) positions.add(at(100 * i / 48));

  const edgesByPath = new Map();
  for (const edge of edgeList) {
    const path = pathAt(paths, edge.start);
    if (!path) continue;
    if (!edgesByPath.has(path)) edgesByPath.set(path, []);
    edgesByPath.get(path).push(edge);
  }
  function pathCrossings(path, u) {
    const crossings = [];
    for (const edge of edgesByPath.get(path) ?? []) {
      const a = vertices[edge.start], b = vertices[edge.end];
      const da = a.u === u ? 0 : a.lateral - u * a.depth;
      const db = b.u === u ? 0 : b.lateral - u * b.depth;
      if ((da > 0) === (db > 0)) continue;
      const p = interpolate(a, b, da / (da - db));
      if (p.depth > 0) crossings.push(p);
    }
    crossings.sort((a, b) => a.depth - b.depth);
    const intervals = [];
    for (let i = 1; i < crossings.length; i += 2) intervals.push([crossings[i - 1], crossings[i]]);
    return intervals;
  }
  function interiorIntervals(u) {
    const result = [];
    const holes = paths.map((path, i) => ({ path, i })).filter(p => p.path.role === "hole");
    for (const [i, path] of paths.entries()) {
      if (path.role === "hole") continue;
      let intervals = pathCrossings(path, u);
      for (const hole of holes) {
        const owner = ownerOf(paths, hole.path);
        if (owner !== i) continue;
        for (const interval of pathCrossings(hole.path, u)) intervals = clipInterval(intervals, interval);
      }
      for (const interval of intervals) result.push({ interval, component: i });
    }
    return result;
  }
  function markColumn(sites) {
    // 사용자가 그린 중정 처마의 높이만으로 벽을 만들지 않는다.
    const physicalSites = roof ? sites.filter(s => !s.point?.innerEave) : sites;
    for (const site of sites) {
      if (!site.point || !Number.isFinite(site.point.depth)) continue;
      if (site.observer && site.foreground !== "가림" && Number.isFinite(site.alt)) {
        const blocker = physicalSites.filter(other => other !== site && other.point &&
          other.point.depth < site.point.depth - 0.01 && Number.isFinite(other.alt) &&
          other.alt >= site.alt && other.distance < site.distance - 0.01)
          .sort((a, b) => a.distance - b.distance)[0];
        if (blocker) {
          site.foreground = "가림";
          site.trace = { ...(site.trace ?? {}), state: "가림", reason: "같은 형상의 앞쪽 표본",
            lastM: blocker.distance, shapeBlock: { m: blocker.distance, height: blocker.point.z } };
          continue;
        }
      }
      if (site.foreground === "통과") {
        const gap = physicalSites.filter(other => other !== site && other.point &&
          other.point.depth < site.point.depth - 0.01 && !Number.isFinite(other.point.z))
          .sort((a, b) => a.point.depth - b.point.depth)[0];
        if (gap) {
          site.foreground = "자료 부족";
          site.trace = { ...(site.trace ?? {}), state: "자료 부족", missing: true, range: "미확인",
            reason: "앞쪽 형상 높이 누락", lastM: gap.point.depth, shapeGap: gap.point.depth };
        }
      }
    }
  }
  // 제외한 변 양끝 사이가 한 표본 간격보다 좁아도 빈 구간을 건너뛰지 않는다.
  for (const edge of edgeList) {
    if (edge.excluded) positions.add((vertices[edge.start].u + vertices[edge.end].u) / 2);
  }
  function columnAt(u) {
    const hits = front.filter(v => v.u === u).map(v => {
      const path = v === fixedPin ? fixedPath : pathAt(paths, v.index);
      return { ...v, innerEave: path.role === "hole", component: ownerOf(paths, path),
        eligible: v === fixedPin || eligibleVertex(shape, v.index) };
    });
    for (const edge of edgeList) {
      const a = vertices[edge.start], b = vertices[edge.end];
      const da = a.u === u ? 0 : a.lateral - u * a.depth;
      const db = b.u === u ? 0 : b.lateral - u * b.depth;
      if ((da > 0) === (db > 0)) continue;
      const p = interpolate(a, b, da / (da - db));
      if (!(p.depth > 0)) continue;
      if (a.u !== u && b.u !== u) {
        const path = pathAt(paths, edge.start);
        hits.push({ ...p, eligible: !edge.excluded, innerEave: path.role === "hole", component: ownerOf(paths, path) });
      }
    }
    if (area && shape.source === "dem") {
      for (const { interval: [a, b], component } of interiorIntervals(u)) {
        if (!(b.depth - a.depth > 0)) continue;
        // 투영 열이 제외 변과 나란히 겹치면 내부 표본도 그 변에 놓인다.
        // 가림 자료로는 남겨 두되 구도 후보에는 다시 넣지 않는다.
        const addSample = ratio => {
          const point = interpolate(a, b, ratio);
          const eligible = !shape.excludedEdges?.length ||
            containsEligible(shape, [point.latitude, point.longitude]);
          hits.push({ ...point, eligible, component });
        };
        if (height.zoom === 15) {
          const t = interiorFractions([a.latitude, a.longitude], [b.latitude, b.longitude], height.zoom);
          if (!t || hits.length + t.length > 512) return { u, sites: [], top: missing, limited: true };
          for (const ratio of t) addSample(ratio);
        } else {
          for (let m = 30; m < b.depth - a.depth; m += 30) addSample(m / (b.depth - a.depth));
        }
      }
    }
    const empty = { foreground: "불일치", empty: true };
    if (height.zoom === 15 && area && shape.source === "dem" && Number.isFinite(camera.eye) &&
        !(selected && hits.some(p => p.index === (fixedPin ? -1 : shape.index)))) {
      const ranked = hits.map(point => {
        const elevationM = elevation(point);
        const alt = Number.isFinite(elevationM) ? foregroundAngles({ ...point, elevationM }, lat, lon, camera.eye).altitude
          : Infinity;
        return { point, alt };
      });
      ranked.sort((a, b) => b.alt - a.alt || a.point.depth - b.point.depth);
      const sites = [];
      let blocker;
      let top;
      for (const { point } of ranked) {
        const site = sample(point, blocker);
        if (!site) continue;
        blocker = site.trace?.blocker;
        sites.push(site);
        if (site.eligible === false) continue;
        if (site.foreground === "통과") {
          const gap = sites.find(other => other !== site && other.point &&
            other.point.depth < site.point.depth - 0.01 && !Number.isFinite(other.point.z));
          const blockerSite = sites.find(other => other !== site && other.point &&
            other.point.depth < site.point.depth - 0.01 && Number.isFinite(other.alt) &&
            other.alt >= site.alt);
          if (blockerSite) {
            site.foreground = "가림";
            site.trace = { ...(site.trace ?? {}), state: "가림", reason: "같은 형상의 앞쪽 표본",
              lastM: blockerSite.distance, shapeBlock: { m: blockerSite.distance, height: blockerSite.point.z } };
          } else if (gap) {
            site.foreground = "자료 부족";
            site.trace = { ...(site.trace ?? {}), state: "자료 부족", missing: true, range: "미확인",
              reason: "앞쪽 형상 높이 누락", lastM: gap.point.depth, shapeGap: gap.point.depth };
          }
        }
        top ??= site;
        if (site.foreground !== "가림") top = site;
        if (site.foreground !== "가림") break;
      }
      return { u, sites, top: top ?? empty, component: top?.point?.component };
    }
    const sites = hits.map(point => sample(point)).filter(Boolean);
    markColumn(sites);
    const eligibleSites = sites.filter(s => s.eligible !== false);
    const visible = eligibleSites.filter(s => s.foreground === "통과")
      .sort((a, b) => b.alt - a.alt || a.distance - b.distance);
    const unknown = eligibleSites.find(s => s.foreground === "자료 부족");
    const top = unknown ?? visible[0] ?? eligibleSites[0] ?? empty;
    return { u, sites, top, component: top.point?.component };
  }
  const columns = [...positions].sort((a, b) => a - b).map(columnAt);
  if (columns.some(c => c.limited)) return { columns: [], anchors: [missing] };
  const visible = columns.map(c => c.top).filter(s => s.foreground === "통과" && s.eligible !== false && !s.empty);
  let anchors;
  if (shape.rule === "fixed" || segment) {
    const vertex = fixedPin || vertices[shape.index];
    const column = columns.find(c => c.u === vertex?.u);
    const fixed = column?.sites.find(s => s.point?.index === vertex?.index);
    anchors = [fixed ?? missing];
  } else if (shape.rule === "any") {
    anchors = visible;
  } else if (shape.rule === "highest") {
    const highest = Math.max(...visible.map(s => s.alt));
    const ties = visible.filter(s => highest - s.alt < 1e-8);
    anchors = [shape.tie === "right" ? ties.at(-1) : ties[0]];
  } else {
    anchors = [columns.find(c => c.u === requested).top];
  }
  const unknown = columns.find(c => c.top.foreground === "자료 부족" && c.top.empty !== true)?.top;
  if (!anchors[0]) anchors = [unknown ?? columns.find(c => !c.top.empty)?.top ?? columns[0].top];
  return shape.rule === "any" ? { columns, anchors, unresolved: unknown, columnAt } : { columns, anchors };
}

export function match(plan, profile, time) {
  const { anchors } = profile;
  const sky = anchors[0].observer && skyPosition(plan, anchors[0], time);
  let best;
  function check(anchor) {
    const result = alignment(plan, anchor, time, sky, profile.columns);
    if (!best || (result.error ?? Infinity) < (best.error ?? Infinity) ||
        (best.error === undefined && result.state === "자료 부족")) best = { ...result, anchor };
    return result;
  }
  if (!profile.columnAt || anchors[0]?.foreground !== "통과") {
    for (const anchor of anchors) check(anchor);
  } else {
    const disk = plan.target === "moon" && plan.moonCriterion === "disk";
    const lower = plan.target === "moon" && plan.moonCriterion === "lower";
    const limits = centerLimits(plan);
    function probe({ u, top, component }) {
      if (!top || top.empty) return;
      const r = check(top);
      if (top.foreground !== "통과") return;
      return { u, component, x: disk || lower ? r.x : r.x - (r.target?.x ?? plan.offsetXDeg),
        y: lower ? r.y - r.radiusDeg - r.target.gap : disk ? r.y : r.y - (r.target?.y ?? plan.offsetYDeg),
        tolerance: lower ? plan.contactToleranceDeg : disk ? r.radiusDeg : null };
    }
    let remaining = 64;
    function refine(a, b) {
      if (a.component !== b.component) return;
      const tx = a.tolerance ?? limits.x, ty = a.tolerance ?? limits.y;
      const lx = Math.min(tx, best.error ?? Infinity), ly = Math.min(ty, best.error ?? Infinity);
      if (Math.min(a.x, b.x) > lx || Math.max(a.x, b.x) < -lx ||
          Math.min(a.y, b.y) > ly || Math.max(a.y, b.y) < -ly ||
          Math.abs(a.x - b.x) > 180 || Math.abs(a.y - b.y) > 180) return;
      if ((Math.abs(a.x - b.x) <= tx / 4 && Math.abs(a.y - b.y) <= ty / 4) || best.error === 0) return;
      const u = (a.u + b.u) / 2;
      if (!remaining || u === a.u || u === b.u) {
        if (best.error === undefined) best = { ...best, state: "자료 부족" };
        return;
      }
      remaining--;
      const mid = probe(profile.columnAt(u));
      if (!mid) return;
      refine(a, mid);
      refine(mid, b);
    }
    let previous;
    for (const column of profile.columns) {
      const current = column.top.foreground === "통과" && column.top.eligible !== false && !column.top.empty
        ? probe(column) : undefined;
      if (previous && current) refine(previous, current);
      previous = current;
    }
  }
  if (best?.error === undefined && best?.state !== "자료 부족" && profile.unresolved) {
    const anchor = profile.unresolved;
    return { ...alignment(plan, anchor, time, sky), anchor };
  }
  return best;
}
