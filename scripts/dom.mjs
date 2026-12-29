export const reducedMotion = () => Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

export const ratio = (value, max) => (max > 0 ? Math.max(0, Math.min(1, value / max)) : 0);

export const meterStyle = (value, max) => `transform:scaleX(${ratio(value, max).toFixed(4)})`;

const painted = new WeakMap();
const focusKey = el => `${el.tagName}|${el.name ?? ""}|${JSON.stringify({ ...el.dataset })}`;

export function paint(el, html, { force = false } = {}) {
  if ( !force && painted.get(el) === html ) return false;
  const active = document.activeElement;
  const key = active && active !== el && el.contains(active) ? focusKey(active) : null;
  el.innerHTML = html;
  painted.set(el, html);
  if ( key ) Array.from(el.querySelectorAll(active.tagName)).find(x => focusKey(x) === key)?.focus({ preventScroll: true });
  return true;
}
