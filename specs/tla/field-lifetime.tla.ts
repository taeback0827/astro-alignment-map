// 한 번의 측위와 그 뒤의 지형 검사. 새 요청·직접 지정은 기존 요청의 취소로 본다.
let open = true;
let toggleQueued = false;
let requested = false;
let ended = false;
let pending = false;
let checking = false;
let visible = false;

// locate.onclick
export function locate() {
  if (!open || requested) return;
  requested = true;
  pending = true;
}

// open 제거 기록은 다음 이벤트 전 관찰자가 처리하고, 같은 작업의 응답도 takeRecords로 확인한다.
export function collapse() {
  if (!open) return;
  open = false;
  toggleQueued = true;
  if (requested) ended = true;
  invalidate();
}

// toggle 이벤트가 전달되기 전에 다시 열 수도 있다.
export function reopen() {
  if (open) return;
  open = true;
  toggleQueued = true;
}

// fieldCheck.clear: request와 revision을 모두 무효화한다.
function invalidate() {
  pending = false;
  checking = false;
  visible = false;
}

// 합쳐진 toggle의 최종 열림 상태는 이전 측위를 복원하지 않는다.
export function toggle() {
  if (!toggleQueued) return;
  toggleQueued = false;
}

// 새 좌표 지정, 핀 변경, 확인 종료, pagehide
export function replace() {
  if (!requested) return;
  ended = true;
  invalidate();
}

// getCurrentPosition 성공 후 setPoint와 update 진입
export function receive() {
  if (!pending || !open) return;
  pending = false;
  checking = true;
  visible = true;
}

// update가 지형 자료를 기다린 뒤 결과를 표시하는 시점
export function terrainReady() {
  if (!checking) return;
  checking = false;
  visible = true;
}

export const noPreviousLocationAfterReopen = () => !open || !ended || !visible;
