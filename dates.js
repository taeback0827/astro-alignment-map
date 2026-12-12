export function dateProgress(dates, completed) {
  const remaining = dates.slice(completed);
  return `날짜 ${completed}/${dates.length}일 완료` +
    (remaining.length ? ` · 미검사 ${remaining.length}일: ${remaining.join(", ")}` : "");
}

// 날짜 산술만 UTC로 한다. 실제 시각은 날짜마다 localMinutes로 구한다.
export function dateSearch(panel, date, change) {
  panel.innerHTML = `
    <summary>여러 날짜와 촬영 방향</summary>
    <form class="dateFields">
      <label>시작일<input name="from" type="date" required></label>
      <label>종료일 · 하루면 비움<input name="until" type="date"></label>
      <label>촬영지 → 전경 방위 (°)<input name="az" type="number" min="0" max="360" step="any" placeholder="제한 없음"></label>
      <label>방위 허용 (±°)<input name="width" type="number" min="0" max="180" step="any" value="1" required></label>
      <button>선택 교체</button><button value="add">날짜 추가</button>
    </form>
    <div class="dateFields"></div>
    <p role="alert"></p>`;
  const form = panel.querySelector("form");
  const { from, until, az, width } = form.elements;
  const list = form.nextElementSibling;
  const warning = list.nextElementSibling;
  let dates = [date];
  from.value = date;
  function render() {
    list.replaceChildren();
    for (const day of dates) {
      const remove = document.createElement("button");
      remove.textContent = `${day} ×`;
      remove.setAttribute("aria-label", `${day} 제외`);
      remove.disabled = dates.length === 1;
      remove.onclick = () => {
        dates = dates.filter(d => d !== day);
        render();
        apply();
      };
      list.append(remove);
    }
  }
  function apply() {
    warning.textContent = "";
    const direction = az.value ? { az: az.valueAsNumber, width: width.valueAsNumber } : null;
    change(dates, direction);
  }
  form.onsubmit = event => {
    event.preventDefault();
    const next = new Set(event.submitter?.value === "add" ? dates : []);
    const end = until.value ? until.valueAsNumber : from.valueAsNumber;
    if (end < from.valueAsNumber) {
      warning.textContent = "종료일은 시작일보다 앞설 수 없습니다.";
      return;
    }
    for (let t = from.valueAsNumber; t <= end; t += 86400000) {
      next.add(new Date(t).toISOString().slice(0, 10));
      if (next.size > 31) {
        warning.textContent = "한 번에 최대 31일까지 선택하세요.";
        return;
      }
    }
    dates = [...next].sort();
    render();
    apply();
  };
  render();
}
