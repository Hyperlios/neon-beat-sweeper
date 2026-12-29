import { TRACKS, Game, isOnBeat, deduce } from './engine.js';
import { AudioEngine } from './audio.js';
import { BoardView } from './board.js';
import { Stage } from './stage.js';
import { Conductor, Breath, BAR } from './acts.js';
import { Contour } from './contour.js';
import { printCover } from './cover.js';
import { clamp, smooth } from './gfx.js';
import { STRINGS } from './i18n.js';
import { ACTIONS, DEFAULT_KEYS, MOUSE, actionOf, bind, cleanKeys, cleanMouse, keyLabel, keyOf, refuse } from './keys.js';

const $ = (id) => document.getElementById(id);
const app = $('app'), canvas = $('board'), area = $('area');
const params = new URLSearchParams(location.search);
const KEY = 'neon-beat-sweeper';
const FEVER_BEATS = 8 * BAR;

// Storage can be blocked inside an iframe, so the game never depends on it.
const save = { best: {}, lang: /^zh/i.test(navigator.language) ? 'zh' : 'en', volume: 1, muted: false, calm: matchMedia('(prefers-reduced-motion: reduce)').matches, track: 0 };
try { Object.assign(save, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* private mode */ }
if (!['zh', 'en'].includes(save.lang)) save.lang = 'en';
if (!save.best || typeof save.best !== 'object' || Array.isArray(save.best)) save.best = {};
save.volume = Number.isFinite(save.volume) ? clamp(save.volume) : 1;
if (!Number.isInteger(save.track)) save.track = 0;
save.mouse = cleanMouse(save.mouse);
save.keys = cleanKeys(save.keys);
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* private mode */ } };

await Promise.race([
  Promise.all([document.fonts.load('italic 900 20px "NBS Kanit"'), document.fonts.load('600 14px "NBS Kanit"'), document.fonts.load('16px "NBS Display CN"', '节')]),
  new Promise((ok) => setTimeout(ok, 2500)),
]).catch(() => {});

const audio = new AudioEngine();
const board = new BoardView(canvas);
const stage = new Stage($('back'), $('fx'));
const conductor = new Conductor(), breath = new Breath(), contour = new Contour();
let game, track, mode = 'sweep', touch = null, last = performance.now(), feverUntil = 0;
let shownScore = 0, roll = null, second = -1, previous = null, bow = null;
let trail = [], cuts = [], recording = null, zoom = 1, pan = { x: 0, y: 0 };
const HOLD = 260, SLIP = 10, ZOOM = 1.5;
// The two phone layouts; styles.css uses the same two queries. "side" is a phone held on its side.
const phone = matchMedia('(max-width: 899px), (orientation: landscape) and (max-height: 519px)');
const side = matchMedia('(orientation: landscape) and (max-width: 899px), (orientation: landscape) and (max-height: 519px)');
const T = () => STRINGS[save.lang];
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const beatMs = () => 60000 / track.bpm;

// ---- text and settings --------------------------------------------------------------------------
function applyLanguage() {
  const t = T();
  document.documentElement.lang = save.lang === 'zh' ? 'zh-CN' : 'en';
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t[el.dataset.t];
  $('lang').textContent = save.lang === 'zh' ? 'EN' : '中';
  $('lang').setAttribute('aria-label', t.langLabel);
  $('volume').setAttribute('aria-label', t.volume);
  $('help').setAttribute('aria-label', t.rules);
  $('modes').setAttribute('aria-label', t.modeLabel);
  $('zoom').setAttribute('aria-label', t.zoomLabel);
  $('tracks').setAttribute('aria-label', t.trackLabel);
  $('layers').setAttribute('aria-label', t.layersLabel);
  canvas.setAttribute('aria-label', t.boardLabel);
  $('tracks').replaceChildren(...TRACKS.map((tr, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'track'; b.dataset.track = tr.id;
    b.style.setProperty('--t', tr.colors[0]);
    b.setAttribute('aria-pressed', String(tr === track));
    b.innerHTML = `<span class="track-no">0${i + 1}</span><span class="track-name">${tr.name}</span><span class="track-info"><span class="bpm">${tr.bpm} BPM · </span>${t[tr.level]} ${tr.cols}×${tr.rows}</span>`;
    b.onclick = () => { openDeck(false); change(i); };
    return b;
  }));
  $('pick').setAttribute('aria-label', t.trackLabel);
  $('layers').replaceChildren(...t.layers.map((name, i) => {
    const s = document.createElement('span');
    s.className = 'layer'; s.textContent = name; s.style.setProperty('--mix', `${i * 25}%`);
    return s;
  }));
  $('bindsOpen').title = t.bindsTitle;
  $('bindsOpen').setAttribute('aria-label', t.bindsTitle);
  $('bindMouse').setAttribute('aria-label', t.mouseLabel);
  showBindings();
  if (game?.result) fillResult();
  applySettings();
  showLayers();
}
function applySettings() {
  const t = T(), off = save.muted || save.volume === 0;
  $('mute').classList.toggle('is-off', off);
  $('mute').setAttribute('aria-label', off ? t.soundOff : t.soundOn);
  $('mute').title = off ? t.soundOff : t.soundOn;
  $('volume').value = Math.round(save.volume * 100);
  $('volume').style.setProperty('--v', `${save.muted ? 0 : save.volume * 100}%`);
  $('motion').classList.toggle('is-off', save.calm);
  $('motion').setAttribute('aria-pressed', String(save.calm));
  $('motion').title = save.calm ? t.motionOff : t.motionOn;
  $('motion').setAttribute('aria-label', $('motion').title);
  $('motion').querySelector('.tool-label').textContent = $('motion').title;
  document.documentElement.classList.toggle('calm', save.calm);
  board.reduced = stage.reduced = save.calm;
  audio.setVolume(save.volume, save.muted);
}
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, name) => values[name]);
const mouseNames = () => {
  const names = [T().leftButton, T().rightButton];
  if (save.mouse === 'right-open') names.reverse();
  return { open: names[0], lock: names[1] };
};
// Every place that names a key or a mouse button is written here, from the bindings in use.
function showBindings() {
  const t = T(), { keys } = save, label = (action) => keyLabel(keys[action]);
  for (const el of document.querySelectorAll('[data-key]')) el.textContent = label(el.dataset.key);
  $('brokenRetry').textContent = `RETRY (${label('retry')})`;
  const names = { ...mouseNames(), scan: label('scan') };
  $('ruleList').replaceChildren(...[1, 2, 3, 4, 5, 6].flatMap((n) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    [dt.textContent, dd.textContent] = t[`rule${n}`].map((text) => fill(text, names));
    return [dt, dd];
  }));
  const groups = { move: ['left', 'up', 'down', 'right'], sweep: ['sweep', 'sweep2'], lock: ['lock'], scan: ['scan'], retry: ['retry'] };
  $('keys').replaceChildren(...Object.entries(groups).map(([name, actions]) => {
    const s = document.createElement('span');
    s.append(...actions.map((action) => {
      const k = document.createElement('kbd');
      k.textContent = label(action);
      return k;
    }), t.keys[name]);
    return s;
  }));
  for (const b of $('bindMouse').children) b.setAttribute('aria-pressed', String(b.dataset.mouse === save.mouse));
  for (const b of $('bindKeys').children) {
    const { action } = b.dataset, on = recording === action;
    b.firstChild.textContent = t.actions[action];
    b.lastChild.textContent = on ? t.pressKey : label(action);
    b.classList.toggle('is-recording', on);
  }
}
// On a phone the three tracks wait behind one button in the top bar.
function openDeck(open) {
  $('deck').classList.toggle('open', open);
  $('pick').setAttribute('aria-expanded', String(open));
}
function setMode(next) {
  mode = next;
  for (const b of $('modes').children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
}

// ---- game flow ----------------------------------------------------------------------------------
// A slanted neon curtain shuts over the screen, the game changes behind it, and it leaves on the other side.
const COVER = 110, LEAVE = 150;
let wiping = 0;
function change(index = TRACKS.indexOf(track)) {
  clearTimeout(wiping);
  const go = () => { wiping = 0; newGame(index); canvas.focus({ preventScroll: true }); };
  const curtain = $('wipe');
  for (const a of curtain.getAnimations()) a.cancel();
  if (save.calm) { go(); return; }
  curtain.animate({ translate: ['-101% 0', '0 0'] }, { duration: COVER, easing: 'cubic-bezier(.3, 0, .6, 1)', fill: 'forwards' });
  // The far side only opens after the new board has been drawn, however long that took.
  wiping = setTimeout(() => { go(); requestAnimationFrame(() => requestAnimationFrame(() => {
    if (wiping) return;
    curtain.animate({ translate: ['0 0', '101% 0'] }, { duration: LEAVE, easing: 'cubic-bezier(.4, 0, .7, 1)' });
    curtain.getAnimations()[0].cancel();
  })); }, COVER);
}
function newGame(index) {
  endTouch(); openDeck(false); setMode('sweep');
  track = TRACKS[index];
  game = new Game(track, params.has('qa') && params.has('seed') ? Number(params.get('seed')) : undefined);
  shownScore = feverUntil = 0; roll = previous = bow = null; second = -1;
  trail = []; cuts = []; zoom = 1; pan = { x: 0, y: 0 };
  $('result').hidden = $('broken').hidden = $('showCover').hidden = true;
  $('scan').hidden = false;
  $('hint').classList.remove('gone');
  app.classList.remove('lost', 'ending');
  app.inert = false; area.style.removeProperty('scale');
  conductor.reset(); breath.reset(); contour.reset();
  stage.setTrack(track); audio.stop(); audio.setTrack(track);
  board.reset(game); board.setAct(0);
  save.track = index; store();
  track.colors.forEach((c, i) => document.documentElement.style.setProperty(`--c${i + 1}`, c));
  if (track.id === 'starlight') document.documentElement.style.setProperty('--c3', '#C9B3FF');
  for (const b of $('tracks').children) b.setAttribute('aria-pressed', String(b.dataset.track === track.id));
  $('pickNo').textContent = track.no;
  $('pickName').innerHTML = `${track.name.length > 12 ? track.name.split(' ')[0] : track.name}<i>${track.cols}×${track.rows}</i>`;
  $('best').textContent = (save.best[track.id]?.score || 0).toLocaleString('en-US');
  $('score').textContent = '0'; $('score').classList.remove('wide');
  layout(); refresh(); showLayers();
}

function layout() {
  if (!game) return;
  const small = phone.matches, tall = small && !side.matches, bar = $('pick').parentElement;
  const seat = (el, parent, before) => { if (el.parentElement !== parent) parent.insertBefore(el, before || null); };
  seat($('mineStat'), tall ? bar : $('hud'), tall ? $('lang').parentElement : $('arrangement'));
  seat($('timeStat'), tall ? bar : $('hud'), tall ? $('lang').parentElement : $('zoom'));
  for (const id of ['motion', 'bindsOpen']) seat($(id), small ? $('deck') : $('lang').parentElement, small ? null : $('help'));
  if (!small) openDeck(false);
  const size = Math.max(90, Math.min(area.clientWidth, area.clientHeight));
  const canZoom = small && size / track.cols < 30 && game.live;
  if (!canZoom) zoom = 1;
  $('zoom').hidden = !canZoom;
  $('zoom').setAttribute('aria-pressed', String(zoom > 1));
  $('zoomText').textContent = zoom > 1 ? '1.5×' : '1×';
  area.classList.toggle('zoomed', zoom > 1);
  board.layout(Math.floor(size * zoom));
  movePan(0, 0);
  const r = (zoom > 1 ? area : canvas).getBoundingClientRect();
  const cell = zoom > 1 ? (r.width - 14) / track.cols : board.cell / board.dpr;
  const top = tall ? bar.getBoundingClientRect().bottom : side.matches ? 0 : bar.getBoundingClientRect().bottom + 10;
  const floor = small && !side.matches ? $('modes').getBoundingClientRect().top : innerHeight;
  stage.layout({ w: innerWidth, h: innerHeight, board: { x: r.x, y: r.y, s: r.width },
    cell, pad: board.pad / board.dpr, narrow: tall, top, floor });
  if (bow) bow.mines.forEach(m => Object.assign(m, board.centre(m.i)));
}
function movePan(dx, dy) {
  if (zoom === 1) { canvas.style.transform = ''; return; }
  const limit = (v, inner, outer) => Math.max(0, Math.min(v, inner - outer));
  pan.x = limit(pan.x - dx, canvas.offsetWidth, area.clientWidth);
  pan.y = limit(pan.y - dy, canvas.offsetHeight, area.clientHeight);
  canvas.style.transform = `translate(${-pan.x}px,${-pan.y}px)`;
}
function toggleZoom() {
  zoom = zoom > 1 ? 1 : ZOOM;
  layout();
  pan = { x: (canvas.offsetWidth - area.clientWidth) / 2, y: (canvas.offsetHeight - area.clientHeight) / 2 };
  movePan(0, 0);
}

function followAct(beat) {
  const change = conductor.update(game, beat);
  if (change?.plan) {
    audio.setAct(change.plan.act, change.plan.beat);
    audio.transition(change.plan.beat);
  } else if (change?.land) {
    stage.world.setAct(change.land, change.beat);
    board.setAct(change.land);
    showLayers();
  }
}
function act(kind, i, onBeat) {
  if (i < 0 || i >= game.size || !game.live || wiping) return;
  const fresh = game.state === 'ready';
  const event = kind === 'lock' && !game.open[i] ? game.lock(i) : game.sweep(i, !fresh && onBeat);
  if (event.type === 'none') return;
  if (fresh && event.type === 'open') { audio.start(); stage.lastBar = -1; followAct(0); $('hint').classList.add('gone'); }
  handle(event, performance.now());
}

function scan() {
  if (!game.fever || game.state !== 'playing' || wiping) return;
  audio.laser();
  handle(game.scan(), performance.now());
}
function release(p, now, beat) {
  if (beat >= feverUntil) { stage.fever(now, p.x, p.y); audio.riser(); }
  const { x, y, s } = stage.g.board;
  const border = Math.max(0, Math.min(p.x - x, x + s - p.x, p.y - y, y + s - p.y));
  board.circle(now + border / stage.field.speed, beatMs() * BAR);
  feverUntil = beat + FEVER_BEATS;
}
function handle(event, t) {
  board.play(event, t);
  if (event.type === 'hint') return;
  const i = event.origin ?? event.i, p = board.centre(i), beat = audio.getBeat();
  if (event.type === 'miss') {
    stage.miss(t, p.x, p.y); audio.miss();
    $('broken').hidden = false; app.classList.add('lost');
    announce(T().missed);
    if (zoom > 1) layout();
  } else {
    const wake = breath.move(beat);
    if (wake) audio.setHush(0, wake);
    if (event.type === 'open') {
      const n = event.cells.length;
      if (!event.scan && !event.win) audio.sweep(n, event.onBeat, n > 1 && event.cells.some(c => game.number[c.i] === 0));
      if (event.first) stage.first(t, p.x, p.y, event.cells);
      else stage.open(t, p.x, p.y, n);
      if (!event.win && previous && event.combo >= 6 && !event.scan) stage.band(t, previous, p, beatMs() / 2);
      previous = p;
      trail.push({ i, kind: 'open', n });
      if (!event.win && (event.first || game.advance >= cuts.length / 4)) cuts.push(contour.of(game));
    } else {
      const on = event.type !== 'unlock';
      audio.lock(on); stage.flag(t, p.x, p.y, on);
      if (on) trail.push({ i, kind: 'lock' });
    }
    if (event.win) finish(event);
    else if (event.feverStart || event.type === 'scan' || event.scan) release(p, t, beat);
  }
  refresh();
}

// Print a record of this actual run: opening contours, played notes and the final mine constellation.
function finish(event) {
  const old = save.best[track.id]?.score || 0;
  game.newBest = game.score > old;
  if (game.newBest) { save.best[track.id] = { score: game.score, rank: game.result.rank, time: Math.round(game.elapsed) }; store(); }
  game.best = Math.max(old, game.score);
  $('best').textContent = game.best.toLocaleString('en-US');
  const order = Array.from(game.flag.keys()).filter(i => game.flag[i]);
  const distance = i => Math.hypot(i % game.cols - event.origin % game.cols, Math.floor(i / game.cols) - Math.floor(event.origin / game.cols));
  order.sort((a, b) => distance(a) - distance(b));
  if (zoom > 1) layout();
  const { from, gap } = audio.win(order.length);
  const mines = order.map(i => ({ i, ...board.centre(i) }));
  bow = { from, gap, mines, rung: 0 };
  stage.bow(from, gap, mines, [...cuts, contour.of(game)]);
  app.classList.add('ending');
  announce(T().cleared);
}
function finale(beat, now) {
  const age = beat - bow.from;
  while (bow.rung < bow.mines.length && age >= BAR + bow.rung * bow.gap) {
    board.bloom(bow.mines[bow.rung++].i, now);
  }
  if (age >= 8 && !bow.printed) { fillResult(); bow.printed = true; }
  if (age < 12) return;
  const k = smooth((age - 12) / BAR);
  if (!save.calm) area.style.scale = 1 - 0.4 * k;
  if ($('result').hidden) showCover();
  $('result').style.opacity = save.calm ? 1 : smooth((age - 12.8) / 2.6);
  if (age >= 16) { bow = null; stage.finale = null; }
}
function showCover() {
  $('result').hidden = false; $('result').style.opacity = '1';
  app.inert = true;
  $('next').focus({ preventScroll: true });
}
function review() {
  bow = stage.finale = null;
  stage.rings.length = 0; stage.marks.length = 0; stage.field.clear();
  $('result').hidden = $('scan').hidden = true;
  $('showCover').hidden = false; app.inert = false;
  app.classList.remove('ending'); area.style.removeProperty('scale'); layout();
  canvas.focus({ preventScroll: true });
}
function fillResult() {
  const t = T(), r = game.result;
  $('rank').textContent = r.rank;
  $('total').textContent = r.score.toLocaleString('en-US');
  const rows = [[t.time, clock(r.time)], [t.maxCombo, `×${r.combo}`], ['ON BEAT', `×${game.beats}`], [t.bonusLocks, `+${r.bonus.locks}`], [t.bonusTime, `+${r.bonus.time}`], [t.bonusPure, `+${r.bonus.pure}`], [t.best, game.best.toLocaleString('en-US')]];
  $('resultStats').replaceChildren(...rows.filter(([, v]) => v !== '+0').flatMap(([k, v]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = v;
    return [dt, dd];
  }));
  $('pure').hidden = !r.pure;
  $('cover').setAttribute('aria-label', `${track.name} · ${t.rank} ${r.rank} · ${t.total} ${r.score}`);
  printCover($('cover'), game, trail, cuts, clock(r.time), t);
}
function restart(el, name) { el.classList.remove(name); void el.offsetWidth; el.classList.add(name); }
function refresh() {
  $('mines').textContent = game.minesLeft;
  $('fever').setAttribute('aria-valuenow', Math.round(game.meter));
  $('scan').disabled = !game.fever || game.state !== 'playing';
  $('scan').classList.toggle('ready', !$('scan').disabled);
  const c = $('combo'), text = `×${game.combo}`;
  if ($('comboValue').textContent !== text) {
    $('comboValue').textContent = text;
    c.firstChild.dataset.ink = 'COMBO';
    $('comboValue').dataset.ink = text;
    c.dataset.depth = game.combo >= 15 ? 3 : game.combo >= 6 ? 2 : 1;
    c.classList.toggle('hundred', game.combo >= 100);
    if (game.combo) restart(c, 'pop');
  }
  c.classList.toggle('on', game.combo > 1);
}
function showLayers() {
  if (!game) return;
  const act = Math.max(1, conductor.act), t = T();
  $('actNo').textContent = t.actNo[act - 1];
  $('actName').textContent = t.acts[track.id][act - 1];
  const n = game.state === 'ready' ? 0 : act + 1;
  $('layers').setAttribute('aria-label', `${t.layersLabel} ${n}/5`);
  [...$('layers').children].forEach((el, i) => el.classList.toggle('on', i < n));
}
const announce = (text) => { $('cellStatus').textContent = text; };
function describe(i) {
  const t = T(), at = t.cellPos.replace('{r}', Math.floor(i / track.cols) + 1).replace('{c}', (i % track.cols) + 1);
  announce(`${at} ${game.open[i] ? game.number[i] || t.cellEmpty : game.flag[i] ? t.cellLocked : t.cellHidden}`);
}

// ---- input --------------------------------------------------------------------------------------
const phase = () => audio.getBeatPhase();
canvas.addEventListener('pointerdown', (e) => {
  const i = board.cellAt(e.clientX, e.clientY), onBeat = isOnBeat(phase());
  board.cursor = -1;
  if (e.pointerType === 'mouse') {
    // The cell answers on the press, like a rhythm-game key.
    // On an open number every button does the same: it opens the remaining neighbours.
    const opens = save.mouse === 'right-open' ? 2 : 0;
    if (e.button === opens) { board.press = i; act(mode, i, onBeat); }
    else if (e.button === 2 - opens) act('lock', i, onBeat);
    else if (e.button === 1 && game.open[i]) act('sweep', i, onBeat);
    return;
  }
  if (touch) { endTouch(); return; } // a second finger is never a move
  board.press = i;
  touch = { id: e.pointerId, i, x: e.clientX, y: e.clientY, onBeat, panning: false, timer: 0 };
  canvas.setPointerCapture?.(e.pointerId);
  // Holding a closed tile fills a ring around the finger; when it is full the star is locked.
  if (i < 0 || !game.live || game.open[i]) return;
  stage.setCharge({ t: performance.now(), x: e.clientX, y: e.clientY, life: HOLD });
  // On a busy phone the timer can run while the finger's release is still waiting its turn, so the release
  // gets one more turn to go first: a quick tap must never become a lock.
  const held = touch;
  held.timer = setTimeout(() => { held.timer = setTimeout(() => {
    if (touch !== held) return;
    held.done = true; board.press = -1; stage.setCharge(null);
    act('lock', i, onBeat); if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(18);
  }); }, HOLD);
});
function endTouch() {
  clearTimeout(touch?.timer);
  stage.setCharge(null);
  touch = null; board.press = -1;
}
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') { board.hover = board.cellAt(e.clientX, e.clientY); return; }
  if (!touch || touch.id !== e.pointerId || touch.done) return;
  if (!touch.panning && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) <= SLIP) return;
  if (zoom === 1) { endTouch(); return; }
  if (!touch.panning) { touch.panning = true; clearTimeout(touch.timer); stage.setCharge(null); board.press = -1; }
  movePan(e.clientX - touch.x, e.clientY - touch.y);
  touch.x = e.clientX; touch.y = e.clientY;
});
canvas.addEventListener('pointerup', (e) => {
  board.press = -1;
  if (e.pointerType === 'mouse' || touch?.id !== e.pointerId) return;
  const { i, onBeat, panning, done } = touch;
  endTouch();
  if (!panning && !done) act(mode, i, onBeat);
});
canvas.addEventListener('pointercancel', endTouch);
canvas.addEventListener('pointerleave', () => { board.hover = board.press = -1; });
// Browsers only let sound start inside a real gesture, and they disagree on which event counts (iOS wants
// the touch itself), so every one of them asks; unlock() does nothing once the sound is running.
let asleep = true; // was there no sound when this gesture began?
for (const type of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'click', 'keydown']) addEventListener(type, (e) => {
  if (type === 'pointerdown' || type === 'keydown') asleep = !audio.awake;
  // Chromium grants activation on touch release. Keep WebKit's synchronous
  // touchstart attempt, and avoid priming a blocked context on other engines.
  if (!audio.ctx && !globalThis.webkitAudioContext && navigator.userActivation?.isActive === false
      && (type === 'touchstart' || (type === 'pointerdown' && e.pointerType === 'touch'))) return;
  audio.unlock();
}, { capture: true, passive: true });
addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll

const dialogOpen = () => $('rules').open || $('binds').open;
const STEPS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || dialogOpen()) return;
  if (e.key === 'Tab' && !$('result').hidden) {
    const buttons = [...document.querySelectorAll('.card-buttons button')];
    const index = buttons.indexOf(document.activeElement);
    buttons[(index + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
    e.preventDefault(); return;
  }
  const key = keyOf(e), action = actionOf(save.keys, key), at = document.activeElement;
  if (key === 'escape') {
    if ($('deck').classList.contains('open')) { openDeck(false); $('pick').focus(); } else if (!$('result').hidden) review();
    return;
  }
  // The slider, and a button reached with Tab, keep the keys that work them.
  if (at?.matches('input') ? key.length > 1 : at?.matches('button:focus-visible') && (key === ' ' || key === 'enter')) return;
  if (!action || (action !== 'retry' && !$('result').hidden)) return;
  e.preventDefault();
  const step = STEPS[action];
  if (e.repeat && !step) return;
  if (action === 'retry') { change(); return; }
  if (action === 'scan') { scan(); return; }
  canvas.focus({ preventScroll: true });
  if (step) {
    const c = board.cursor < 0 ? Math.floor(game.size / 2) : board.cursor;
    const x = c % track.cols + (board.cursor < 0 ? 0 : step[0]), y = Math.floor(c / track.cols) + (board.cursor < 0 ? 0 : step[1]);
    if (x >= 0 && y >= 0 && x < track.cols && y < track.rows) board.cursor = y * track.cols + x;
    if (zoom > 1) {
      const c = board.centre(board.cursor), r = area.getBoundingClientRect(), h = board.cell / board.dpr / 2;
      movePan(clamp(c.x, r.left + h, r.right - h) - c.x, clamp(c.y, r.top + h, r.bottom - h) - c.y);
    }
    describe(board.cursor);
  } else if (board.cursor >= 0) {
    act(action === 'lock' ? 'lock' : 'sweep', board.cursor, isOnBeat(phase()));
    if (game.state !== 'lost') describe(board.cursor);
  }
});

$('modes').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); });
$('scan').onclick = scan;
$('zoom').onclick = toggleZoom;
$('retry').onclick = $('brokenRetry').onclick = $('again').onclick = () => change();
$('next').onclick = () => change((TRACKS.indexOf(track) + 1) % TRACKS.length);
$('review').onclick = review;
$('showCover').onclick = showCover;
$('download').onclick = () => {
  const a = document.createElement('a');
  a.download = `NBS-${track.no}-${$('cover').dataset.edition}.png`;
  a.href = $('cover').toDataURL('image/png');
  a.click();
};
$('pick').onclick = () => openDeck(!$('deck').classList.contains('open'));
addEventListener('pointerdown', (e) => { if (!e.target.closest?.('#deck, #pick')) openDeck(false); }, { capture: true });
$('lang').onclick = () => { save.lang = save.lang === 'zh' ? 'en' : 'zh'; store(); applyLanguage(); };
// Pressed while nothing sounds yet, the button turns the sound on, whatever it showed: a first tap must not mute.
$('mute').onclick = () => {
  if (save.volume === 0) { save.volume = 1; save.muted = false; } else save.muted = !asleep && !save.muted;
  asleep = false; store(); applySettings();
  if (!save.muted) audio.chirp();
};
$('volume').oninput = (e) => { save.volume = e.target.value / 100; save.muted = false; store(); applySettings(); };
$('motion').onclick = () => { save.calm = !save.calm; store(); applySettings(); };
$('help').onclick = () => $('rules').showModal();
$('rulesClose').onclick = () => $('rules').close();
for (const id of ['rules', 'binds']) $(id).onclick = (e) => { if (e.target === $(id)) $(id).close(); };

// ---- key bindings -------------------------------------------------------------------------------
$('bindKeys').append(...ACTIONS.map((action) => {
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.action = action;
  b.append(document.createElement('span'), document.createElement('b'));
  b.onclick = () => { if (recording === action) record(null); else record(action); };
  return b;
}));
const say = (text, values = {}) => { $('bindMessage').textContent = fill(text, values); };
function record(action) {
  recording = action;
  say(T().bindHint);
  showBindings();
}
function openBindings() {
  $('rules').close(); openDeck(false);
  record(null);
  $('binds').showModal();
}
$('bindsOpen').onclick = $('rulesBinds').onclick = openBindings;
$('bindsClose').onclick = () => $('binds').close();
// The keys answer at once after closing, whatever had the focus before.
$('binds').addEventListener('close', () => { record(null); canvas.focus({ preventScroll: true }); });
$('binds').addEventListener('cancel', (e) => { if (recording) { e.preventDefault(); record(null); } });
$('binds').addEventListener('pointerdown', (e) => {
  if (recording && e.target.closest('button')?.dataset.action !== recording) record(null);
}, { capture: true });
$('bindMouse').onclick = (e) => {
  const mouse = e.target.closest('button')?.dataset.mouse;
  if (!mouse) return;
  save.mouse = mouse; store(); showBindings();
  say(T().bindMouseDone, mouseNames());
};
$('bindsReset').onclick = () => {
  save.mouse = MOUSE[0]; save.keys = { ...DEFAULT_KEYS }; store();
  record(null); say(T().bindReset);
};
let taken = null; // the physical key just recorded; until it is let go it must not press a button as well
addEventListener('keydown', (e) => {
  if (!recording) {
    if (e.repeat && e.code === taken) { e.preventDefault(); e.stopPropagation(); }
    return;
  }
  e.preventDefault(); e.stopPropagation();
  if (e.repeat) return;
  taken = e.code;
  if (e.key === 'Escape') { record(null); return; }
  const t = T(), no = refuse(e);
  if (no) { say(no === 'modifier' ? t.bindModifier : t.bindReserved); return; }
  const action = recording, key = keyOf(e), other = bind(save.keys, action, key);
  store(); record(null);
  say(other ? t.bindSwap : t.bindDone, {
    action: t.actions[action], key: keyLabel(key), other: t.actions[other], otherKey: keyLabel(save.keys[other] ?? ''),
  });
}, { capture: true });
addEventListener('keyup', (e) => { if (e.code === taken) { taken = null; e.preventDefault(); e.stopPropagation(); } }, { capture: true });

let resizing = 0;
const relayout = () => { cancelAnimationFrame(resizing); resizing = requestAnimationFrame(layout); };
for (const type of ['resize', 'orientationchange']) addEventListener(type, relayout);
visualViewport?.addEventListener('resize', relayout);
document.addEventListener('visibilitychange', () => { if (document.hidden) { endTouch(); audio.pause(); } else { last = performance.now(); audio.resume(); } });

// ---- frame loop ---------------------------------------------------------------------------------
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now;
  if (document.hidden || (!bow && !$('result').hidden)) return;
  if (!dialogOpen()) game.tick(dt);
  const beat = audio.getBeat(), phase = beat % 1, playing = game.state === 'playing';
  const fever = playing && beat < feverUntil;
  audio.fever = fever;
  if (playing) {
    followAct(beat);
    breath.step(beat, audio.beat, dt);
    if (breath.resting && !breath.wake) audio.setHush(1);
  }
  if (bow) finale(beat, now);
  const freeze = bow && beat - bow.from < 0.5;
  if (!freeze) stage.draw(now, dt, { beat, spb: audio.beat, energy: audio.getEnergy(beat),
    advance: game.advance, hush: playing ? breath.hush : 0, fever, playing, shape: contour.of(game) });
  board.draw(now, phase, { fever, onBeat: playing && isOnBeat(phase), charge: game.meter / 100 });
  if (roll?.to !== game.score && shownScore !== game.score) {
    roll = { from: shownScore, to: game.score, t: now };
    restart($('score'), 'lit');
  }
  if (shownScore !== game.score) {
    const k = save.calm ? 1 : clamp((now - roll.t) / 240);
    shownScore = Math.round(roll.from + (roll.to - roll.from) * (1 - (1 - k) ** 3));
    $('score').textContent = shownScore.toLocaleString('en-US');
    $('score').classList.toggle('wide', shownScore >= 10000);
  }
  if (Math.floor(game.elapsed) !== second) { second = Math.floor(game.elapsed); $('time').textContent = clock(second); }
}

applyLanguage();
newGame(TRACKS[save.track] ? save.track : 0);
if (params.has('qa')) globalThis.__nbs = {
  get game() { return game; }, audio, stage, board, act, scan, deduce, conductor, breath, contour,
  get zoom() { return zoom; }, get touch() { return touch; }, get bow() { return bow; },
};
requestAnimationFrame(frame);
