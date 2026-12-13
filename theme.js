// 첫 화면을 그리기 전에 적용하고, 촬영 계획과는 따로 저장한다.
(() => {
  const key = "astro-night";
  const root = document.documentElement;

  function display(night) {
    root.classList.toggle("night-mode", night);
    for (const button of document.querySelectorAll(".night")) {
      button.setAttribute("aria-pressed", String(night));
    }
  }

  function restore() {
    try {
      const saved = localStorage.getItem(key);
      display(saved === null ? matchMedia("(prefers-color-scheme: dark)").matches : saved === "on");
    } catch {
      // 저장소를 차단한 브라우저에서도 현재 화면은 전환할 수 있다.
      display(root.classList.contains("night-mode"));
    }
  }

  restore();
  addEventListener("pageshow", event => {
    if (event.persisted) restore();
  });
  addEventListener("DOMContentLoaded", () => {
    display(root.classList.contains("night-mode"));
    for (const button of document.querySelectorAll(".night")) {
      button.addEventListener("click", () => {
        const night = !root.classList.contains("night-mode");
        display(night);
        try {
          localStorage.setItem(key, night ? "on" : "off");
        } catch {
          // 현재 문서에서만 유지한다.
        }
      });
    }
  });
})();
