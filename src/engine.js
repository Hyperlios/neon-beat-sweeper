// Pure game logic: no DOM, no audio, no clock. Runs unchanged in Node and the browser.

export const TRACKS = [
  { id: 'candy', no: '01', name: 'CANDY POP', bpm: 124, cols: 9, rows: 9, mines: 10, par: 120, level: 'easy', stars: 3,
    colors: ['#FF2A9D', '#FFEE00', '#00F0FF'] },
  { id: 'cyber', no: '02', name: 'CYBER PULSE', bpm: 128, cols: 12, rows: 12, mines: 22, par: 300, level: 'normal', stars: 6,
    colors: ['#00F0FF', '#9B4DFF', '#FF2A9D'] },
  { id: 'starlight', no: '03', name: 'STARLIGHT OVERDRIVE', bpm: 136, cols: 15, rows: 15, mines: 36, par: 540, level: 'hard', stars: 9,
    colors: ['#FFD13B', '#FF2E63', '#8E5BFF'] },
];

export const RULES = { cell: 10, perNumber: 5, onBeat: 50, lockBonus: 30, pureBonus: 1000, timeBonus: 10, beatWindow: 0.17, maxAttempts: 1324, opening: { least: 0.165, most: 0.249, fill: 0.85, anchors: 2, ring: 5 } };

export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const neighbourCache = new Map();
export function neighbours(cols, rows) {
  const key = cols * 1000 + rows;
  if (neighbourCache.has(key)) return neighbourCache.get(key);
  const table = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const list = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if ((dx || dy) && nx >= 0 && ny >= 0 && nx < cols && ny < rows) list.push(ny * cols + nx);
    }
    table.push(list);
  }
  neighbourCache.set(key, table);
  return table;
}

export const isOnBeat = (phase) => phase <= RULES.beatWindow || phase >= 1 - RULES.beatWindow;

/**
 * Everything provable from the visible numbers alone.
 * shown[i] = -1 while covered, otherwise the number. Player flags are deliberately not consulted.
 * Rules: single number, pairwise set difference inside a 5x5 window, and the global mine count.
 */
export function deduce(cols, rows, mineCount, shown, known = new Uint8Array(cols * rows)) {
  const near = neighbours(cols, rows);
  const n = cols * rows, SAFE = 1, MINE = 2;
  const safe = [], mines = [];
  const mark = (i, v) => {
    if (known[i]) return false;
    known[i] = v;
    (v === SAFE ? safe : mines).push(i);
    return true;
  };
  for (let changed = true; changed;) {
    changed = false;
    const rules = new Map();
    for (let i = 0; i < n; i++) {
      if (shown[i] <= 0) continue;
      let left = shown[i];
      const cells = [];
      for (const j of near[i]) if (shown[j] < 0) {
        if (known[j] === MINE) left--;
        else if (!known[j]) cells.push(j);
      }
      if (!cells.length) continue;
      if (left === 0) { for (const j of cells) mark(j, SAFE); changed = true; }
      else if (left === cells.length) { for (const j of cells) mark(j, MINE); changed = true; }
      else rules.set(i, { cells, left });
    }
    if (changed) continue;
    for (const [i, a] of rules) {
      const x = i % cols, y = (i / cols) | 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if ((!dx && !dy) || x + dx < 0 || x + dx >= cols) continue;
        const b = rules.get((y + dy) * cols + x + dx);
        if (!b) continue;
        const onlyA = a.cells.filter((c) => !b.cells.includes(c));
        if (a.left - b.left !== onlyA.length) continue;
        for (const c of onlyA) changed = mark(c, MINE) || changed;
        for (const c of b.cells) if (!a.cells.includes(c)) changed = mark(c, SAFE) || changed;
      }
      if (changed) break;
    }
    if (changed) continue;
    const rest = [];
    let left = mineCount;
    for (let i = 0; i < n; i++) if (shown[i] < 0) {
      if (known[i] === MINE) left--;
      else if (!known[i]) rest.push(i);
    }
    if (rest.length && left === 0) { for (const i of rest) mark(i, SAFE); }
    else if (rest.length && left === rest.length) { for (const i of rest) mark(i, MINE); }
  }
  return { safe, mines };
}

/** Flood-open from `start`; returns [{ i, d }] in ripple order (d = ring distance from the click). */
function flood(near, number, isOpen, starts) {
  const out = [], seen = new Set(starts);
  let ring = [...starts];
  for (let d = 0; ring.length; d++) {
    const next = [];
    for (const i of ring) {
      out.push({ i, d });
      if (number[i] === 0) for (const j of near[i]) if (!seen.has(j) && !isOpen(j)) { seen.add(j); next.push(j); }
    }
    ring = next;
  }
  return out;
}

export function numbersFor(cols, rows, mine) {
  const near = neighbours(cols, rows);
  return Uint8Array.from(mine, (m, i) => (m ? 9 : near[i].reduce((s, j) => s + mine[j], 0)));
}

/** Plays the board using deduction only. True when it can be cleared without a single guess. */
export function solvable(cols, rows, mineCount, number, first) {
  const near = neighbours(cols, rows);
  const shown = new Int8Array(cols * rows).fill(-1);
  const known = new Uint8Array(cols * rows);
  let left = cols * rows - mineCount;
  let todo = [first];
  while (todo.length) {
    for (const { i } of flood(near, number, (j) => shown[j] >= 0, todo.filter((i) => shown[i] < 0))) {
      if (shown[i] < 0) { shown[i] = number[i]; left--; }
    }
    if (!left) return true;
    todo = deduce(cols, rows, mineCount, shown, known).safe;
  }
  return false;
}

/** 3BV: the minimum number of sweeps needed without chording. */
export function boardValue(cols, rows, number) {
  const near = neighbours(cols, rows), seen = new Uint8Array(cols * rows);
  let value = 0;
  for (let i = 0; i < number.length; i++) if (number[i] === 0 && !seen[i]) {
    value++;
    for (const c of flood(near, number, () => false, [i])) seen[c.i] = 1;
  }
  for (let i = 0; i < number.length; i++) if (!seen[i] && number[i] < 9) value++;
  return value;
}

/**
 * What the first tap shows. `anchors` are opened numbers with exactly as many closed neighbours as
 * their number says: all of those are mines, at a glance. `leads` tells whether marking them makes at
 * least one closed cell safe by looking at a single number again. `faults` is 0 for a good start.
 */
export function opening(cols, rows, mines, number, first) {
  const near = neighbours(cols, rows), rule = RULES.opening, safe = cols * rows - mines;
  const cells = flood(near, number, () => false, [first]), shown = new Uint8Array(cols * rows);
  let left = cols, right = 0, top = rows, bottom = 0;
  for (const { i } of cells) {
    const x = i % cols, y = (i - x) / cols;
    shown[i] = 1;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const box = (right - left + 1) * (bottom - top + 1), sure = new Set();
  let anchors = 0;
  for (const { i } of cells) if (number[i]) {
    const closed = near[i].filter((j) => !shown[j]);
    if (closed.length === number[i]) { anchors++; for (const j of closed) sure.add(j); }
  }
  const leads = cells.some(({ i }) => {
    if (!number[i]) return false;
    const closed = near[i].filter((j) => !shown[j]), known = closed.filter((j) => sure.has(j)).length;
    return known === number[i] && closed.length > known;
  });
  const share = cells.length / safe;
  const faults = Number(cells.length > box * rule.fill) + Number(anchors < rule.anchors)
    + Number(!leads) + Number(share < rule.least || share > rule.most);
  return { count: cells.length, box, anchors, leads, faults };
}

// On the 9×9 board a compact, irregular opening in the middle is rare.
// Three connected zeroes in a bend give a 17-cell patch in a 5×4 box.
// Randomise its orientation, the position of the tap and every border mine.
// This is only a candidate. It goes through the same full proof as any deal.
function compactDeal(cols, rows, mines, first, near, rng) {
  const randomIndex = list => Math.floor(rng() * list.length);
  const dx = rng() < .5 ? 1 : -1, dy = rng() < .5 ? 1 : -1, swap = rng() < .5;
  const bend = [[0, 0], [dx, 0], [2 * dx, dy]], [sx, sy] = bend[randomIndex(bend)];
  const patch = new Set();
  for (const [u, v] of bend) {
    const x = first % cols + (swap ? v - sy : u - sx);
    const y = Math.floor(first / cols) + (swap ? u - sx : v - sy);
    if (x < 1 || x >= cols - 1 || y < 1 || y >= rows - 1) return null;
    const i = y * cols + x;
    patch.add(i);
    for (const j of near[i]) patch.add(j);
  }
  const edges = [...patch].map(i => near[i].filter(j => !patch.has(j)))
    .filter(a => a.length).sort((a, b) => a.length - b.length);
  const anchors = edges.filter(a => a.length <= 3), placed = new Set();
  for (let k = 0; k < 2; k++) {
    const [group] = anchors.splice(randomIndex(anchors), 1);
    for (const j of group) placed.add(j);
  }
  // Every remaining rim number must touch a mine, or the flood would escape.
  for (const group of edges) if (!group.some(i => placed.has(i))) placed.add(group[randomIndex(group)]);
  if (placed.size > mines) return null;
  const pool = near.map((_, i) => i).filter(i => !patch.has(i) && !placed.has(i));
  while (placed.size < mines) placed.add(pool.splice(randomIndex(pool), 1)[0]);
  const result = new Uint8Array(near.length);
  for (const i of placed) result[i] = 1;
  return result;
}

export function generate({ cols, rows, mines }, first, rng) {
  const near = neighbours(cols, rows);
  const clear = new Set([first, ...near[first]]);
  const pool = [];
  for (let i = 0; i < cols * rows; i++) if (!clear.has(i)) pool.push(i);
  // The cells two steps away from the tap. A good opening nearly always ends at a star or two in there,
  // so dealing those first finds one many times sooner than waiting for chance.
  const ring = pool.filter((i) => Math.max(Math.abs((i % cols) - (first % cols)), Math.abs(Math.floor(i / cols) - Math.floor(first / cols))) === 2);
  const seeded = Math.floor(ring.length / RULES.opening.ring);
  const original = pool.slice();
  // A complete ordinary search with seed 14 fits inside the first 320 draws.
  // Use the rest of the random budget to diversify rare centre openings.
  const compact = cols === 9 && rows === 9 && mines === 10 && near[first].length === 8;
  for (let attempts = 1; attempts <= RULES.maxAttempts; attempts++) {
    // No weakening the opening after a long search. From a fresh pool this sequence has a
    // zero-fault, logic-solvable deal in ≤296 draws at each of the 450 starting cells (tested).
    if (attempts === 1025) { rng = makeRng(14); pool.splice(0, pool.length, ...original); }
    let mine = compact && attempts > 320 && attempts <= 1024 ? compactDeal(cols, rows, mines, first, near, rng) : null;
    if (!mine) {
      mine = new Uint8Array(cols * rows);
      for (let k = 0; k < mines; k++) {
        const r = k < seeded ? Math.max(k, pool.indexOf(ring[Math.floor(rng() * ring.length)])) : k + Math.floor(rng() * (pool.length - k));
        [pool[k], pool[r]] = [pool[r], pool[k]];
        mine[pool[k]] = 1;
      }
    }
    const number = numbersFor(cols, rows, mine);
    if (opening(cols, rows, mines, number, first).faults) continue;
    if (solvable(cols, rows, mines, number, first)) return { mine, number, attempts, solved: true, faults: 0 };
  }
  throw new Error('No verified opening for this board configuration');
}

export class Game {
  constructor(track, seed = (Math.random() * 2 ** 32) >>> 0) {
    this.track = track;
    this.seed = seed >>> 0;
    this.rng = makeRng(this.seed);
    this.cols = track.cols;
    this.rows = track.rows;
    this.size = track.cols * track.rows;
    this.near = neighbours(track.cols, track.rows);
    this.mine = new Uint8Array(this.size);
    this.number = new Uint8Array(this.size);
    this.open = new Uint8Array(this.size);
    this.flag = new Uint8Array(this.size);
    this.state = 'ready';
    this.solved = false;
    this.bv = 0;
    this.opened = 0;
    this.first = 0;
    this.locks = 0;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.sweeps = 0;
    this.beats = 0;
    this.meter = 0;
    this.fever = false;
    this.fevers = 0;
    this.scans = 0;
    this.elapsed = 0;
    this.hit = -1;
    this.result = null;
  }

  get progress() { return this.opened / (this.size - this.track.mines); }
  /** How far the player has come after the opening: the first sweep is a gift, so it does not move the show. */
  get advance() {
    const rest = this.size - this.track.mines - this.first;
    return this.first && rest > 0 ? (this.opened - this.first) / rest : this.state === 'won' ? 1 : 0;
  }
  get minesLeft() { return this.track.mines - this.locks; }
  get live() { return this.state === 'ready' || this.state === 'playing'; }
  shown() { return Int8Array.from(this.open, (o, i) => (o ? this.number[i] : -1)); }

  /** Only time spent playing counts, and time never causes a loss. */
  tick(seconds) { if (this.state === 'playing') this.elapsed += seconds; }

  sweep(i, onBeat = false) {
    if (!this.live || this.flag[i]) return { type: 'none' };
    if (this.open[i]) return this.chord(i, onBeat);
    if (this.state === 'ready') {
      const board = generate(this.track, i, this.rng);
      this.mine = board.mine;
      this.number = board.number;
      this.solved = board.solved;
      this.bv = boardValue(this.cols, this.rows, this.number);
      // A speculative lock before the first click may not cut the proved opening in half.
      if (this.locks) for (const { i: j } of flood(this.near, this.number, () => false, [i])) {
        if (this.flag[j]) { this.flag[j] = 0; this.locks--; }
      }
      this.state = 'playing';
    }
    return this.#reveal([i], i, onBeat, 'open');
  }

  chord(i, onBeat = false) {
    if (this.state !== 'playing' || !this.open[i] || !this.number[i]) return { type: 'none' };
    const targets = this.near[i].filter((j) => !this.open[j] && !this.flag[j]);
    const flags = this.near[i].filter((j) => this.flag[j]).length;
    if (!targets.length) return { type: 'none' };
    if (flags !== this.number[i]) return { type: 'hint', cells: targets };
    return this.#reveal(targets, i, onBeat, 'chord');
  }

  lock(i) {
    if (!this.live || this.open[i]) return { type: 'none' };
    this.flag[i] ^= 1;
    this.locks += this.flag[i] ? 1 : -1;
    if (this.flag[i]) return { type: 'lock', i };
    const broke = this.combo;
    this.combo = 0;
    return { type: 'unlock', i, broke };
  }

  /** Spends the FEVER charge: pins one unlocked mine, or opens one safe cell when every mine is already locked. */
  scan() {
    if (this.state !== 'playing' || !this.fever) return { type: 'none' };
    const mines = [], safe = [];
    for (let i = 0; i < this.size; i++) if (!this.open[i]) {
      if (this.mine[i]) { if (!this.flag[i]) mines.push(i); } else safe.push(i);
    }
    const edge = (i) => this.near[i].some((j) => this.open[j]);
    const pool = mines.length ? mines : safe;
    const front = pool.filter(edge);
    const from = front.length ? front : pool;
    const i = from[Math.floor(this.rng() * from.length)];
    this.scans++;
    this.fever = false;
    this.meter = 0;
    if (this.mine[i]) {
      this.flag[i] = 1;
      this.locks++;
      return { type: 'scan', kind: 'lock', i, cells: [] };
    }
    if (this.flag[i]) { this.flag[i] = 0; this.locks--; }
    const event = this.#reveal([i], i, false, 'scan', false);
    return { ...event, type: event.type, scan: true, kind: 'open' };
  }

  #reveal(starts, origin, onBeat, how, charge = true) {
    const bomb = starts.find((j) => this.mine[j]);
    if (bomb !== undefined) return this.#lose(bomb);
    const cells = flood(this.near, this.number, (j) => this.open[j] || this.flag[j], starts);
    for (const { i } of cells) this.open[i] = 1;
    this.opened += cells.length;
    const first = this.first === 0;
    if (first) this.first = this.opened;
    const mult = this.fever ? 2 : 1;
    let feverStart = false;
    if (charge) {
      this.sweeps++;
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      if (onBeat) this.beats++;
      if (!this.fever) {
        const step = 100 / Math.max(6, this.bv * 0.42);
        this.meter = Math.min(100, this.meter + step * Math.min(3, Math.ceil(cells.length / 3)) * (onBeat ? 1.6 : 1));
        if (this.meter >= 100) { this.fever = true; this.fevers++; feverStart = true; }
      }
    }
    const base = cells.reduce((s, c) => s + RULES.cell + RULES.perNumber * this.number[c.i], 0);
    const points = Math.round(base * (1 + Math.min(this.combo, 20) * 0.05)) * mult + (onBeat && charge ? RULES.onBeat : 0);
    this.score += points;
    const event = { type: 'open', how, origin, cells, points, onBeat: onBeat && charge, combo: this.combo, first, feverStart, win: false };
    if (this.opened === this.size - this.track.mines) { event.left = this.#win(); event.win = true; }
    return event;
  }

  #lose(i) {
    this.state = 'lost';
    this.hit = i;
    const broke = this.combo;
    this.combo = 0;
    const cells = [];
    for (let j = 0; j < this.size; j++) if (this.mine[j] !== this.flag[j]) cells.push(j);
    return { type: 'miss', i, broke, cells };
  }

  #win() {
    this.state = 'won';
    let correct = 0;
    const left = [];
    for (let i = 0; i < this.size; i++) if (this.mine[i]) { if (this.flag[i]) correct++; else left.push(i); this.flag[i] = 1; }
    this.locks = this.track.mines;
    const pure = this.scans === 0;
    const bonus = {
      locks: correct * RULES.lockBonus,
      time: Math.max(0, Math.round((this.track.par - this.elapsed) * RULES.timeBonus)),
      pure: pure ? RULES.pureBonus : 0,
    };
    this.score += bonus.locks + bonus.time + bonus.pure;
    const rating = rate(this);
    this.result = { rank: rankFor(rating, pure), rating, pure, bonus, score: this.score, combo: this.maxCombo, time: this.elapsed };
    return left;
  }
}

/** 0..100 from accuracy and flow. Clear time is never part of it. */
export function rate(game) {
  const efficiency = Math.min(1, game.bv / Math.max(1, game.sweeps));
  const groove = game.beats / Math.max(1, game.sweeps);
  return Math.round(40 * Math.min(1, efficiency / 0.8) + 20 * Math.min(1, groove / 0.45)
    + (game.fevers ? 20 : 0) + (game.maxCombo === game.sweeps ? 20 : 0));
}

export function rankFor(rating, pure) {
  if (pure) return rating >= 88 ? 'S+' : 'S';
  return rating >= 88 ? 'S' : rating >= 65 ? 'A' : 'B';
}
