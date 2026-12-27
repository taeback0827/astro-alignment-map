const fields = ["targetName", "raUnit", "ra", "dec"];
const orion = [
  ["알닐람", "hours", "05:36:12.8", "-01:12:06.9"],
  ["민타카", "hours", "05:32:00.4", "-00:17:56.7"],
  ["알니타크", "hours", "05:40:45.5", "-01:56:33.3"],
];

export function starEditor(form, saved, update) {
  const rows = form.querySelector("#starRows");
  const plus = form.querySelector("#addStar");
  function add(star = {}) {
    const row = document.createElement("div");
    row.className = "starRow";
    row.innerHTML = `<label>역할<select data-key="role"><option value="required">필수</option><option value="optional">참고</option></select></label>
      <label>이름 · J2000<input data-key="targetName" maxlength="60"></label>
      <label>적경 단위<select data-key="raUnit"><option value="hours">시</option><option value="degrees">도</option></select></label>
      <label>적경<input data-key="ra" placeholder="05:32:00.4"></label>
      <label>적위 (±도)<input data-key="dec" placeholder="-00:17:56.7"></label>
      <button type="button">삭제</button>`;
    for (const field of row.querySelectorAll("[data-key]")) {
      if (star[field.dataset.key] !== undefined) field.value = star[field.dataset.key];
    }
    row.querySelector("button").onclick = () => {
      row.remove();
      plus.disabled = false;
      update();
    };
    rows.append(row);
    plus.disabled = rows.childElementCount >= 12;
    return row;
  }
  for (const star of saved?.stars ?? []) add(star);
  plus.onclick = () => {
    add().querySelector("input").focus();
    update();
  };
  form.querySelector("#orionStars").onclick = () => {
    rows.replaceChildren();
    fields.forEach((key, i) => form.elements[key].value = orion[0][i]);
    form.elements.frameEpoch.value = "J2000";
    for (const key of ["majorArcmin", "minorArcmin", "paDeg"]) form.elements[key].value = "";
    for (const data of orion.slice(1)) add(Object.fromEntries(fields.map((key, i) => [key, data[i]])));
    update();
  };
  return () => [...rows.children].map(row => {
    const star = { frameEpoch: "J2000" };
    for (const field of row.querySelectorAll("[data-key]")) star[field.dataset.key] = field.value;
    return star;
  });
}
