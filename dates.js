// 시간대 기계 이름 대신 한국어 이름과 UTC 차이를 함께 보여 준다.
export function zoneLabel(timeZone, date = new Date()) {
  try {
    const parts = (type) => new Intl.DateTimeFormat("ko-KR", { timeZone, timeZoneName: type })
      .formatToParts(date).find(part => part.type === "timeZoneName")?.value;
    const name = parts("longGeneric");
    const offset = parts("longOffset") ?? "";
    const match = offset.match(/^(?:GMT|UTC)(?:([+\-\u2212])(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?)?$/);
    if (!match) return name || timeZone;
    const [, sign = "+", hour = "0", minute = "00", second = "00"] = match;
    const tail = second !== "00" ? `:${minute}:${second}` : minute !== "00" ? `:${minute}` : "";
    const utc = `UTC${sign === "-" || sign === "\u2212" ? "-" : "+"}${Number(hour)}${tail}`;
    return name && !/^(?:GMT|UTC)/.test(name) ? `${name} (${utc})` : utc;
  } catch {
    return timeZone;
  }
}

export function dateProgress(dates, completed) {
  const remaining = dates.slice(completed);
  return `날짜 ${completed}/${dates.length}일 완료` +
    (remaining.length ? ` · 미검사 ${remaining.length}일: ${remaining.join(", ")}` : "");
}

// 날짜 산술만 UTC로 한다. 실제 시각은 날짜마다 localMinutes로 구한다.
export function dateSearch(panel, date, change, validateDate) {
  panel.innerHTML = `
    <summary>여러 날짜와 촬영 방향</summary>
    <form class="dateFields">
      <label>시작일<input name="from" type="date" required aria-describedby="dateError"></label>
      <label>종료일 · 하루면 비움<input name="until" type="date" aria-describedby="dateError"></label>
      <p id="dateError" role="alert"></p>
      <label>촬영지 → 전경 방위 (°)<input name="az" type="number" min="0" max="360" step="any" placeholder="제한 없음"></label>
      <label>방위 허용 (±°)<input name="width" type="number" min="0" max="180" step="any" value="1" required></label>
      <p>선택 교체는 선택한 날짜 전체를 입력한 기간으로 바꿉니다. 날짜 추가는 기존 날짜를 유지합니다.</p>
      <button>선택 교체</button><button value="add">날짜 추가</button>
    </form>
    <p role="status"></p>
    <div class="dateFields"></div>`;
  const form = panel.querySelector("form");
  const { from, until, az, width } = form.elements;
  const warning = form.querySelector("#dateError");
  const status = panel.querySelector('[role="status"]');
  const list = panel.querySelector("div.dateFields");
  let dates = [date];
  from.value = date;
  function render(result) {
    status.textContent = `${result} · ${dates.length}일 선택 (최대 31일)`;
    if (dates.length === 1) status.textContent += " · 최소 1일은 남겨야 합니다.";
    list.replaceChildren();
    for (const [index, day] of dates.entries()) {
      const remove = document.createElement("button");
      remove.disabled = dates.length === 1;
      remove.textContent = remove.disabled ? day : `${day} ×`;
      remove.setAttribute("aria-label", `${day} 제외`);
      remove.onclick = () => {
        dates = dates.filter(d => d !== day);
        apply(`${day} 제외`);
        const adjacent = list.children[index] ?? list.lastElementChild;
        (adjacent.disabled ? from : adjacent).focus();
      };
      list.append(remove);
    }
  }
  function clearError() {
    warning.textContent = "";
    until.removeAttribute("aria-invalid");
  }
  from.oninput = until.oninput = clearError;
  function showError(message) {
    warning.textContent = message;
    until.setAttribute("aria-invalid", "true");
    until.focus();
  }
  function apply(result) {
    clearError();
    render(result);
    const direction = az.value ? { az: az.valueAsNumber, width: width.valueAsNumber } : null;
    change(dates, direction);
  }
  form.onsubmit = event => {
    event.preventDefault();
    const adding = event.submitter?.value === "add";
    const next = new Set(adding ? dates : []);
    const end = until.value ? until.valueAsNumber : from.valueAsNumber;
    const error = validateDate?.(from.value) || (until.value && validateDate?.(until.value));
    if (error) return showError(error);
    if (end < from.valueAsNumber) {
      showError("종료일은 시작일보다 앞설 수 없습니다.");
      return;
    }
    for (let t = from.valueAsNumber; t <= end; t += 86400000) {
      next.add(new Date(t).toISOString().slice(0, 10));
      if (next.size > 31) {
        showError("한 번에 최대 31일까지 선택하세요.");
        return;
      }
    }
    const result = adding ? `${next.size - dates.length}일 추가` : "선택 교체 완료";
    dates = [...next].sort();
    apply(result);
  };
  render("현재 선택");
}
