export function rangesBetween(first, last, errorAt) {
  const ranges = [];
  let range;
  for (let minute = first; minute <= last; minute++) {
    const distance = errorAt(minute);
    if (distance === undefined) {
      range = undefined;
      continue;
    }
    if (!range) {
      range = { start: minute, best: minute, distance };
      ranges.push(range);
    }
    range.end = minute;
    if (distance < range.distance) {
      range.best = minute;
      range.distance = distance;
    }
  }
  return ranges;
}

// 한 촬영지·전경·판정 조건의 현지 날짜 시작부터 경과한 초.
// 숫자는 일치 오차, null은 불일치, 문자열은 가림, undefined는 자료 부족, 빈 칸은 미계산.
export function moonWindows(samples) {
  const last = samples.length - 1;
  const miss = s => samples[s] === null || typeof samples[s] === "string";
  return {
    checked: rangesBetween(0, last, s => samples[s] === undefined ? undefined : 0),
    missing: rangesBetween(0, last, s => Object.hasOwn(samples, s) && samples[s] === undefined ? 0 : undefined),
    blocked: rangesBetween(0, last, s => typeof samples[s] === "string" ? 0 : undefined),
    windows: rangesBetween(0, last, s => Number.isFinite(samples[s]) ? samples[s] : undefined).map(window => ({
      ...window, startKnown: miss(window.start - 1), endKnown: miss(window.end + 1),
    })),
  };
}

// 각 장의 가능한 시작 구간을 첫 장 기준으로 옮겨 교집합을 구한다.
// 서로 다른 일치 구간에 담긴 두 장 사이에는 가림이나 결측이 있어도 된다.
export function exposureStarts(windows, duration, count, interval) {
  const single = windows.map(({ start, end }) => ({ start, end: Math.floor(end - duration) }))
    .filter(r => r.start <= r.end);
  let starts = single;
  for (let i = 1; i < count && starts.length; i++) {
    const shift = i * interval;
    const next = [];
    let j = 0;
    for (const range of starts) {
      while (j < single.length && single[j].end - shift < range.start) j++;
      for (let k = j; k < single.length && single[k].start - shift <= range.end; k++) {
        next.push({ start: Math.max(range.start, single[k].start - shift),
          end: Math.min(range.end, single[k].end - shift) });
      }
    }
    starts = next;
  }
  return starts;
}

export function exposureShots(samples, first, duration, count, interval) {
  return Array.from({ length: count }, (_, i) => {
    const start = first + i * interval;
    const end = start + duration;
    const issues = new Set();
    let matched = 0;
    for (let s = start; s <= Math.ceil(end); s++) {
      if (!Object.hasOwn(samples, s)) issues.add("미검사");
      else if (samples[s] === undefined) issues.add("자료 부족");
      else if (typeof samples[s] === "string") issues.add(samples[s]);
      // 양 끝에서 확인된 시간만 센다. 한 점만 닿으면 겹친 시간은 0초다.
      if (s > start && Number.isFinite(samples[s - 1]) && Number.isFinite(samples[s])) {
        matched += Math.min(s, end) - (s - 1);
      }
    }
    const state = issues.size ? [...issues].join(" · ") :
      matched === end - start ? "전체 일치" : matched ? "일부 일치" : "불일치";
    return { start, end, state, matched };
  });
}

export function minuteControls(slider, jump) {
  const box = document.createElement("div");
  box.className = "minute-steps";
  box.innerHTML = `
    <label>시작부터 (분) <input id="${slider.id}-offset" type="number" min="0" required></label>
    <button type="button" id="${slider.id}-back">−1분</button>
    <button type="button">+1분</button>`;
  const input = box.querySelector("input");
  const [back, next] = box.querySelectorAll("button");
  back.onclick = () => jump(slider.valueAsNumber - 1);
  next.onclick = () => jump(slider.valueAsNumber + 1);
  function change() {
    if (input.reportValidity()) jump(+slider.min + input.valueAsNumber);
  }
  input.onchange = change;
  input.onkeydown = event => {
    if (event.key === "Enter") {
      event.preventDefault();
      change();
    }
  };
  return {
    box,
    sync() {
      input.max = slider.max - slider.min;
      input.value = slider.valueAsNumber - slider.min;
      back.disabled = slider.value === slider.min;
      next.disabled = slider.value === slider.max;
    },
  };
}

export function playback(slider, button, showMinute) {
  let timer;
  function pause() {
    clearInterval(timer);
    timer = undefined;
    button.textContent = "재생";
  }
  function jump(minute) {
    pause();
    slider.value = minute;
    showMinute();
  }
  slider.addEventListener("input", () => {
    if (slider.value === slider.max) pause();
    showMinute();
  });
  button.addEventListener("click", () => {
    if (timer !== undefined) return pause();
    if (slider.value === slider.max) jump(slider.min);
    button.textContent = "일시정지";
    timer = setInterval(() => {
      slider.stepUp();
      showMinute();
      if (slider.value === slider.max) pause();
    }, 1000);
  });
  slider.disabled = false;
  button.disabled = false;
  return { pause, jump };
}
