// Mouse and keyboard bindings. A key is stored as the lower-case character it types ("f"),
// or as the lower-case name of a named key ("arrowup", "enter", " ").

export const MOUSE = ['left-open', 'right-open'];

export const DEFAULT_KEYS = Object.freeze({
  up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright',
  sweep: ' ', sweep2: 'enter', lock: 'x', scan: 'f', retry: 'r',
});

export const ACTIONS = Object.keys(DEFAULT_KEYS);

const NAMED = {
  arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→',
  ' ': 'Space', enter: 'Enter', backspace: 'Bksp', delete: 'Del', insert: 'Ins',
  home: 'Home', end: 'End', pageup: 'PgUp', pagedown: 'PgDn',
};
const MODIFIERS = ['shift', 'control', 'alt', 'altgraph', 'meta', 'os', 'capslock', 'numlock', 'scrolllock', 'fn', 'fnlock'];
const PRINTABLE = /^[!-~]$/;

const usable = key => typeof key === 'string' && key === key.toLowerCase()
  && (Object.hasOwn(NAMED, key) || PRINTABLE.test(key));

/** The key of a keydown event. Input methods and non-Latin layouts fall back to the physical key. */
export function keyOf(e) {
  const key = (e.key ?? '').toLowerCase();
  if (usable(key) || MODIFIERS.includes(key)) return key;
  const physical = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code ?? '');
  if (physical && (key.length <= 1 || ['process', 'unidentified', 'dead'].includes(key))) {
    return (physical[1] ?? physical[2]).toLowerCase();
  }
  return key;
}

/** Why a pressed key cannot be bound: 'modifier', 'reserved', or null when it can. */
export function refuse(e) {
  const key = keyOf(e);
  if (MODIFIERS.includes(key)) return 'modifier';
  if (e.ctrlKey || e.metaKey || e.altKey || !usable(key)) return 'reserved';
  return null;
}

export const keyLabel = key => NAMED[key] ?? key.toUpperCase();

/** Stored preferences are untrusted: anything unusable goes back to its default. */
export function cleanKeys(raw) {
  const keys = { ...DEFAULT_KEYS };
  if (raw && typeof raw === 'object') {
    for (const action of ACTIONS) {
      if (Object.hasOwn(raw, action) && usable(raw[action])) keys[action] = raw[action];
    }
  }
  // Two actions on one key would leave one of them dead.
  return new Set(Object.values(keys)).size === ACTIONS.length ? keys : { ...DEFAULT_KEYS };
}

export const cleanMouse = raw => (MOUSE.includes(raw) ? raw : MOUSE[0]);

export const actionOf = (keys, key) => ACTIONS.find(action => keys[action] === key) ?? null;

/** Binds a key. If another action already has it, the two swap; returns that action or null. */
export function bind(keys, action, key) {
  const other = actionOf(keys, key);
  if (other === action) return null;
  if (other) keys[other] = keys[action];
  keys[action] = key;
  return other;
}
