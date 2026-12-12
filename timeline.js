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
