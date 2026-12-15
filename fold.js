// Fold-away panels: a report shows its summary first and keeps the details one click away.
// Each fold remembers on this device whether it was left open (key sm_fold).
import { icon } from "./icons.js";

const KEY = "sm_fold";
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };

export function fold(id, title, body, { open = false, ic = "", note = "" } = {}) {
  const v = saved()[id];
  return `<details class="fold" data-fold="${id}" ${(v === undefined ? open : v) ? "open" : ""}>
    <summary><span class="fold-t">${ic ? icon(ic, 18) : ""}<span>${title}</span></span>${note ? `<span class="fold-note">${note}</span>` : ""}<span class="fold-chev" aria-hidden="true">${icon("chev-down", 18)}</span></summary>
    <div class="fold-body">${body}</div></details>`;
}

// printing shows everything: open the folds for the print, then put them back
let closed = [];
window.addEventListener("beforeprint", () => { closed = [...document.querySelectorAll("details.fold:not([open])")]; closed.forEach((d) => { d.dataset.printing = "1"; d.open = true; }); });
window.addEventListener("afterprint", () => { closed.forEach((d) => { d.open = false; delete d.dataset.printing; }); closed = []; });

// call once per screen element: remembers each fold's state when it is opened or closed
export function bindFolds(el) {
  if (el._folds) return;
  el._folds = true;
  el.addEventListener("toggle", (e) => {
    const d = e.target;
    if (!(d instanceof HTMLElement) || !d.matches("details.fold") || d.dataset.printing) return;
    const s = saved(); s[d.dataset.fold] = d.open;
    localStorage.setItem(KEY, JSON.stringify(s));
  }, true);
}
