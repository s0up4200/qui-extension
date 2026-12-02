// PROTOTYPE, throwaway: five page badge designs, switched by a floating bar on the tracker page.
// Question: how small can the page badge get without breaking the rows of a tracker page?
// Lives on the branch prototype/page-badges only.

export type Tone = 'have' | 'ready' | 'pending';

export interface BadgeLook {
  label: string;
  short: string;
  title: string;
  tone: Tone;
}

export interface Variant {
  key: string;
  name: string;
  // Shadow root style and content of the inline badge, or null for no inline badge.
  inline: ((look: BadgeLook) => { style: string; content: Node[] }) | null;
  // Marks the row itself, with no element in the row's flow.
  marksRow: boolean;
}

const COLORS: Record<Tone, string> = {
  have: 'oklch(0.6 0.17 260)',
  ready: 'oklch(0.62 0.15 150)',
  pending: 'oklch(0.6 0.01 260)',
};

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

function el(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export const VARIANTS: Variant[] = [
  {
    key: 'A',
    name: 'Today: full pill',
    marksRow: false,
    inline: (look) => ({
      style: `
:host { all: initial; display: inline-block; margin: 0 0 0 6px; vertical-align: middle; }
button { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; gap: 5px;
  padding: 1px 8px 1px 3px; border-radius: 999px; white-space: nowrap; cursor: pointer;
  font: 600 11px/16px ${FONT}; color: #fff; background: ${COLORS[look.tone]}; }
.mark { padding: 0 5px; border-radius: 999px; background: rgb(0 0 0 / 0.28); font-weight: 800; }`,
      content: [el('span', 'mark', 'qui'), el('span', '', look.label)],
    }),
  },
  {
    key: 'B',
    name: 'Short chip',
    marksRow: false,
    inline: (look) => ({
      style: `
:host { all: initial; display: inline; margin: 0 0 0 4px; }
button { all: unset; display: inline-block; padding: 0 4px; border-radius: 3px; white-space: nowrap; cursor: pointer;
  font: 700 9px/13px ${FONT}; letter-spacing: 0.02em; vertical-align: 1px; color: #fff; background: ${COLORS[look.tone]}; }`,
      content: [document.createTextNode(`qui ${look.short}`)],
    }),
  },
  {
    key: 'C',
    name: 'Dot',
    marksRow: false,
    inline: (look) => ({
      style: `
:host { all: initial; display: inline; margin: 0 0 0 5px; }
button { all: unset; display: inline-block; width: 8px; height: 8px; border-radius: 50%; cursor: pointer;
  vertical-align: 1px; background: ${COLORS[look.tone]}; box-shadow: 0 0 0 2px rgb(0 0 0 / 0.25); }`,
      content: [],
    }),
  },
  {
    key: 'D',
    name: 'Row stripe (nothing in the row)',
    marksRow: true,
    inline: null,
  },
  {
    key: 'E',
    name: 'Text note',
    marksRow: false,
    inline: (look) => ({
      style: `
:host { display: inline; margin: 0 0 0 0.4em; }
button { all: unset; display: inline; cursor: pointer; font: inherit; font-size: 0.8em; font-weight: 600;
  color: ${COLORS[look.tone]}; }
button:hover { text-decoration: underline; }`,
      content: [document.createTextNode(`✓ ${look.short === '✓' ? 'in qui' : `${look.short} in qui`}`)],
    }),
  },
];

const STORAGE_KEY = 'qui-badge-prototype';
const CHANGE_EVENT = 'qui-badge-prototype-change';

export interface PrototypeState {
  variant: Variant;
  everyRow: boolean;
}

export function readState(): PrototypeState {
  let saved: { key?: string; everyRow?: boolean } = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
  } catch {}
  return { variant: VARIANTS.find((v) => v.key === saved.key) ?? VARIANTS[0]!, everyRow: !!saved.everyRow };
}

function writeState(state: PrototypeState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ key: state.variant.key, everyRow: state.everyRow }));
  document.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

export function onStateChange(listener: (state: PrototypeState) => void): () => void {
  const handler = () => listener(readState());
  document.addEventListener(CHANGE_EVENT, handler);
  return () => document.removeEventListener(CHANGE_EVENT, handler);
}

export const ROW_ATTRIBUTE = 'data-qui-row';

export function rowStyle(marker: string): HTMLStyleElement {
  const style = document.createElement('style');
  style.setAttribute(marker, 'prototype-style');
  style.textContent = (['have', 'ready', 'pending'] as Tone[]).map((tone) => `
[${ROW_ATTRIBUTE}="${tone}"] > :first-child, li[${ROW_ATTRIBUTE}="${tone}"], div[${ROW_ATTRIBUTE}="${tone}"] {
  box-shadow: inset 3px 0 0 ${COLORS[tone]} !important;
}
tr[${ROW_ATTRIBUTE}="${tone}"] > :first-child { box-shadow: inset 3px 0 0 ${COLORS[tone]} !important; }`).join('\n');
  return style;
}

export function mountSwitcher(marker: string): void {
  document.querySelector(`[${marker}="prototype-switcher"]`)?.remove();
  const host = document.createElement('div');
  host.setAttribute(marker, 'prototype-switcher');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
<style>
:host { all: initial; position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 2147483647; }
.bar { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 999px;
  background: #ffd400; color: #111; font: 600 13px/20px ${FONT}; box-shadow: 0 4px 16px rgb(0 0 0 / 0.5); }
button { all: unset; cursor: pointer; padding: 0 8px; border-radius: 999px; font-size: 16px; }
button:hover { background: rgb(0 0 0 / 0.12); }
label { display: flex; gap: 4px; align-items: center; font-weight: 500; cursor: pointer; }
.tag { font-weight: 800; letter-spacing: 0.04em; }
</style>
<div class="bar">
  <span class="tag">PROTOTYPE</span>
  <button class="prev" title="Previous (←)">‹</button>
  <span class="name"></span>
  <button class="next" title="Next (→)">›</button>
  <label><input type="checkbox" class="every"> sample on every row</label>
</div>`;
  const name = shadow.querySelector('.name')!;
  const every = shadow.querySelector<HTMLInputElement>('.every')!;
  const show = () => {
    const state = readState();
    name.textContent = `${state.variant.key} · ${state.variant.name}`;
    every.checked = state.everyRow;
  };
  const step = (by: number) => {
    const state = readState();
    const at = VARIANTS.indexOf(state.variant);
    writeState({ ...state, variant: VARIANTS[(at + by + VARIANTS.length) % VARIANTS.length]! });
    show();
  };
  shadow.querySelector('.prev')!.addEventListener('click', () => step(-1));
  shadow.querySelector('.next')!.addEventListener('click', () => step(1));
  every.addEventListener('change', () => {
    writeState({ ...readState(), everyRow: every.checked });
  });
  const flagged = window as unknown as { quiBadgeKeys?: boolean };
  if (!flagged.quiBadgeKeys) flagged.quiBadgeKeys = true, document.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable]')) return;
    if (event.key === 'ArrowLeft') step(-1);
    if (event.key === 'ArrowRight') step(1);
  });
  show();
  document.body.append(host);
}
