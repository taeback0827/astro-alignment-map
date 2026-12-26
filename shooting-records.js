import { createSearch, localMinutes, targetLabel } from "./alignment.mjs";
import { existingHeight, offset, valid } from "./field.js";
import { evaluateTerrain } from "./field.mjs";

const el = id => document.getElementById(id);
const prefix = "shootingRecord.v1.";
const coord = ll => ll.map(n => n.toFixed(6) + "°").join(", ");
const angle = n => (Math.abs(n)<.0005 ? 0 : n).toFixed(3);

function evaluate(context,ll,time,height,tripod,cameraM) {
  if (!height) {
    const model = cameraM == null ? context.model :
      createSearch({...context.plan,cameraM,mode:"center",dateDirection:context.terrainPlan.dateDirection});
    const result = model.inspect(model.sky(time),ll);
    return {state:result?.matched ? "일치" : "구도 밖", result, eye:cameraM ?? context.plan.cameraM};
  }
  if (cameraM != null) height = Object.assign(height.bind(null),height,{cameraM});
  const {style,state,result,eye} = evaluateTerrain(context,ll,time,height,tripod);
  return {state:style === "passed" ? "통과" : state, result, eye};
}

function scope(height) {
  if (!height) return "기하 추정 · 가림 미검사";
  if (height.sourceAt) return "구도·지형·건물 검사";
  return height.delft ? "델프트 구도·가림 검사" : "구도·지형 검사 · 건물 미확인";
}

function actualTime(fields, zone) {
  if (!zone) return null;
  const date = fields.actualDate.value;
  const clock = fields.clock.value;
  const minutes = localMinutes(date,zone).filter(row => row.label.slice(0,5) === clock.slice(0,5));
  fields.fold.parentElement.hidden = minutes.length < 2;
  if (!minutes.length) throw new Error("입력한 시간대에 존재하지 않는 시각입니다.");
  if (minutes.length > 1 && !fields.fold.value) throw new Error("반복된 시각 중 어느 쪽인지 선택하세요.");
  const minute = minutes[minutes.length === 1 ? 0 : Number(fields.fold.value)];
  return new Date(+minute.time + Number(clock.slice(6))*1000);
}

function verdict(check) {
  if (!check) return "시간대 미확인 · 계산 보류";
  const {eye,state,result} = check;
  const height = Number.isFinite(eye) ? `해발 ${eye.toFixed(2)} m` : "높이 미확인";
  const angles = Number.isFinite(result?.x) && Number.isFinite(result?.y)
    ? ` · 좌우 ${angle(result.x)}° / 상하 ${angle(result.y)}°` : "";
  return `${height} · ${state}${angles}`;
}

function describe(record) {
  const {plan,pin,actual,label,plannedAt,plannedLabel,move,before,after,rule} = record;
  const delta = actual.time ? (Date.parse(actual.time)-Date.parse(plannedAt))/1000 : null;
  const gap = delta == null ? "시간차 미확인" : `시간차 ${delta>0 ? "+" : ""}${delta}초`;
  return [
    `${label} · ${targetLabel(plan)} · 전경 ${coord([plan.latitude,plan.longitude])} / ${plan.elevationM} m`,
    `계획 ${plan.date} ${plannedLabel} ${plan.timeZone} · ${coord(pin)} · ${plan.sensorWidthMm} × ${plan.sensorHeightMm} mm / ${plan.focalLengthMm} mm`,
    `실제 ${actual.date} ${actual.clock} ${actual.zone || "시간대 미확인"}${actual.fold} · ${coord(actual.ll)} · ${actual.tripod ? "지상" : "해발"} ${actual.height} m`,
    `계획에서 직선 ${move} · ${gap} · 근거 ${actual.source}`,
    `계산 기준 · ${rule}`,
    `계획 예측 · ${before}`,
    `실제 조건 재계산 · ${after}`,
    `직접 관측 · ${actual.observation || "미기록"}`,
  ].join("\n").replace(/(\d) (mm?)(?=[ /·\n]|$)/g,"$1 $2");
}

export function shootingRecords(context,pause) {
  const panel = el("shootingRecords"), form = el("recordForm"), fields = form.elements;
  const history = el("recordHistory"), preview = el("recordPreview"), save = el("saveRecord");
  let draft, revision = 0;
  function invalidate() {
    revision++;
    draft = null;
    preview.textContent = "";
    save.hidden = true;
  }
  function reset() {
    invalidate();
    form.reset();
    panel.open = false;
    fields.fold.parentElement.hidden = true;
    history.replaceChildren();
  }
  function update() {
    invalidate();
    const {plan,pin,row,label} = context();
    form.hidden = !pin;
    el("recordPlan").textContent = pin
      ? `계획 · ${label} · ${plan.date} ${row.label} ${plan.timeZone} · ${coord(pin)}`
      : "먼저 지도에서 촬영지를 고정하세요.";
    fields.zone.options[1].textContent = plan.timeZone;
  }
  function list() {
    history.replaceChildren();
    try {
      const keys = Object.keys(localStorage).filter(key => key.startsWith(prefix)).sort().reverse();
      for (const key of keys) {
        const article = document.createElement("article");
        try {
          article.textContent = describe(JSON.parse(localStorage.getItem(key)));
        } catch {
          article.textContent = "읽을 수 없는 촬영 기록";
        }
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "이 기록 삭제";
        remove.onclick = () => {
          try {
            localStorage.removeItem(key);
            article.remove();
            if (!draft) preview.textContent = "촬영 기록을 삭제했습니다.";
          } catch { preview.textContent = "기록을 삭제하지 못했습니다."; }
        };
        article.append(document.createElement("br"),remove);
        history.append(article);
      }
    } catch { history.textContent = "이 브라우저에서 기록을 읽을 수 없습니다."; }
  }
  panel.ontoggle = () => {
    if (!panel.open) { reset(); return; }
    pause();
    update();
    list();
  };
  form.oninput = event => {
    invalidate();
    if (["actualDate","clock","zone"].includes(event.target.name)) {
      fields.fold.value = "";
      fields.fold.parentElement.hidden = true;
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    pause();
    invalidate();
    const id = revision;
    const ctx = context();
    const {pin,plan,row,survey,compass,label,terrainPlan} = ctx;
    if (!pin || !panel.open) return;
    const ll = [fields.lat.valueAsNumber,fields.lon.valueAsNumber];
    const source = fields.source.value.trim(), observation = fields.observation.value.trim();
    const zone = fields.zone.value === "plan" ? plan.timeZone : fields.zone.value;
    const tripod = fields.heightMode.value === "tripod", height = fields.heightM.valueAsNumber;
    const heightData = survey?.height ?? survey?.dem;
    const dem = heightData && !heightData.sourceAt && !heightData.delft ? existingHeight(heightData) : heightData;
    try {
      if (!valid(ll) || !source || !Number.isFinite(height)) throw new Error("좌표·높이·입력 근거를 확인하세요.");
      if (tripod && height<=0) throw new Error("지상 높이는 0 m보다 크게 입력하세요.");
      if (tripod && dem?.sourceAt && !Number.isFinite(dem(...ll))) {
        await dem.load();
        if (id !== revision) return;
      }
      if (tripod && (!dem || !Number.isFinite(dem(...ll)))) {
        throw new Error("해당 좌표의 지면 표고가 필요합니다. 구역 검사 후 다시 시도하거나 카메라 해발을 입력하세요.");
      }
      const time = actualTime(fields,zone);
      const actual = {ll,source,observation,tripod,height,zone,date:fields.actualDate.value,
        clock:fields.clock.value,fold:fields.fold.value ? ` (${Number(fields.fold.value)+1}번째)` : "",
        time:time?.toISOString() ?? null};
      preview.textContent = "실제 조건 계산 중";
      let before, after;
      do {
        before = evaluate(ctx,pin,row.time,dem,survey?.tripod);
        const eye = tripod ? dem(...ll)+height : height;
        after = time && evaluate(ctx,ll,time,dem,tripod ? height : undefined,eye);
        if (!dem?.sourceAt || !await dem.load()) break;
        if (id !== revision) return;
      } while (true);
      if (id !== revision) return;
      const {options,roofPin,...snapshot} = {...terrainPlan,date:plan.date};
      draft = {plan:snapshot,pin,plannedAt:row.time.toISOString(),plannedLabel:row.label,label,actual,
        move:offset(pin,ll,compass),rule:scope(dem),before:verdict(before),after:verdict(after)};
      preview.textContent = describe(draft);
      save.hidden = false;
    } catch (error) {
      if (id === revision) preview.textContent = error.message;
    }
  };
  save.onclick = () => {
    if (!draft) return;
    try {
      const key = prefix + Date.now() + "." + (crypto.randomUUID?.() ?? performance.now());
      localStorage.setItem(key,JSON.stringify(draft));
      invalidate();
      form.reset();
      fields.fold.parentElement.hidden = true;
      preview.textContent = "이 브라우저에 촬영 기록을 저장했습니다.";
      list();
    } catch { preview.textContent = "기록 저장 실패 · 브라우저의 저장 권한과 남은 공간을 확인하세요."; }
  };
  reset();
  return {reset,update};
}
