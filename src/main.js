import { TRACKS, Game, isOnBeat, deduce } from './engine.js';
import { AudioEngine } from './audio.js';
import { BoardView } from './board.js';
import { Stage } from './stage.js';
import { actAt } from './world.js';
import { SlimeCharacter as Character } from './character_slime.js'; // the one line to change for a new character
import { STRINGS } from './i18n.js';
import { Spring } from './spring.js';
import { ACTIONS, DEFAULT_KEYS, MOUSE, actionOf, bind, cleanKeys, cleanMouse, keyLabel, keyOf, refuse } from './keys.js';

const $ = (id) => document.getElementById(id);
const app = $('app'), canvas = $('board'), area = $('area');
const params = new URLSearchParams(location.search);
const KEY = 'neon-beat-sweeper';
const RAINBOW = ['#FF8AC4', '#FFE66B', '#7CF7C4', '#7ED9FF', '#C4A2FF'];

// Storage can be blocked inside an iframe, so the game never depends on it.
const save = { best: {}, lang: /^zh/i.test(navigator.language) ? 'zh' : 'en', volume: 1, muted: false, calm: matchMedia('(prefers-reduced-motion: reduce)').matches, track: 0 };
try { Object.assign(save, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* private mode */ }
save.mouse = cleanMouse(save.mouse);
save.keys = cleanKeys(save.keys);
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* private mode */ } };

const character = await Character.load();
await Promise.race([
  Promise.all([document.fonts.load('italic 900 20px "NBS Kanit"'), document.fonts.load('600 14px "NBS Kanit"'), document.fonts.load('16px "NBS Display CN"', '节')]),
  new Promise((ok) => setTimeout(ok, 2500)),
]).catch(() => {});

const audio = new AudioEngine();
const board = new BoardView(canvas);
const stage = new Stage($('back'), $('fx'), character);

let game, track, mode = 'sweep', touch = null, last = performance.now(), feverUntil = 0, shownScore = 0, resultTimer = 0, feverOn = false, second = -1, pulseOn = false, shoutEnd = 0, shoutWeight = 0, strikes = 0;
// The act on stage, the acts already announced this run, and the magnified view for small screens.
let recording = null; // the action waiting for its new key
let actNow = -1, seen = new Set(), zoom = 1, pan = { x: 0, y: 0 };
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
  $('motion').setAttribute('aria-label', t.motionOn);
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
  if (save.calm) { go(); return; }
  const curtain = $('wipe');
  for (const a of curtain.getAnimations()) a.cancel();
  curtain.animate({ translate: ['-101% 0', '0 0'] }, { duration: COVER, easing: 'cubic-bezier(.3, 0, .6, 1)', fill: 'forwards' });
  // The far side only opens after the new board has been drawn, however long that took.
  wiping = setTimeout(() => { go(); requestAnimationFrame(() => requestAnimationFrame(() => {
    if (wiping) return;
    curtain.animate({ translate: ['0 0', '101% 0'] }, { duration: LEAVE, easing: 'cubic-bezier(.4, 0, .7, 1)' });
    curtain.getAnimations()[0].cancel();
  })); }, COVER);
}
function newGame(index = TRACKS.indexOf(track)) {
  const changed = track !== TRACKS[index];
  track = TRACKS[index];
  clearTimeout(resultTimer);
  game = new Game(track, params.has('qa') && params.has('seed') ? Number(params.get('seed')) : undefined);
  shownScore = 0; roll = null; filling = false; barSpring.set(0); feverUntil = shoutEnd = 0; second = -1; endTouch();
  $('result').hidden = $('broken').hidden = true;
  $('hint').classList.remove('gone');
  stage.clearEffects(); stage.world.reset(); character.reset(performance.now()); strikes = 0;
  actNow = -1; seen.clear(); zoom = 1;
  audio.stop(); audio.setTrack(track); audio.setProgress(0, false);
  board.reset(game);
  if (changed) {
    save.track = index; store();
    stage.setTrack(track);
    track.colors.forEach((c, i) => document.documentElement.style.setProperty(`--c${i + 1}`, c));
    for (const b of $('tracks').children) b.setAttribute('aria-pressed', String(b.dataset.track === track.id));
    $('pickNo').textContent = `0${index + 1}`;
    $('pickName').innerHTML = `${track.name.length > 12 ? track.name.split(' ')[0] : track.name}<i>${track.cols}×${track.rows}</i>`;
  }
  if (track.id === 'starlight') document.documentElement.style.setProperty('--c3', '#C9B3FF'); // lighter violet, for text contrast
  $('best').textContent = (save.best[track.id]?.score || 0).toLocaleString('en-US');
  layout(); refresh(); showLayers();
}
function layout() {
  if (!game) return;
  app.style.transform = '';
  const small = phone.matches;
  // A phone has one slim bar on top and one thumb row; everything else floats over the stage.
  const seat = (el, parent, before = null) => { if (el.parentElement !== parent) parent.insertBefore(el, before); };
  const thumb = $('modes').parentElement;
  seat($('scan'), small ? thumb : $('fever'), small ? $('retry') : null);
  seat($('layers'), small ? $('fever') : $('hud'), small ? null : $('zoom'));
  seat($('mineStat'), small ? $('pick').parentElement : $('hud'), small ? $('lang').parentElement : $('layers'));
  seat($('timeStat'), small ? $('pick').parentElement : $('hud'), small ? $('lang').parentElement : $('zoom'));
  for (const id of ['motion', 'bindsOpen']) seat($(id), small ? $('deck') : $('lang').parentElement, small ? null : $('help'));
  if (!small) openDeck(false);
  const w = area.clientWidth, h = area.clientHeight;
  const size = Math.floor(Math.max(200, Math.min(w, h * track.cols / track.rows)));
  const canZoom = small && size / track.cols < 30;
  if (!canZoom) zoom = 1;
  $('zoom').hidden = !canZoom;
  seat($('zoom'), small ? $('stage') : $('hud'));
  $('zoom').setAttribute('aria-pressed', String(zoom > 1));
  $('zoomText').textContent = zoom > 1 ? '1.5×' : '1×';
  area.classList.toggle('zoomed', zoom > 1);
  document.documentElement.style.setProperty('--board-w', `${size}px`);
  board.layout(Math.floor(size * zoom));
  movePan(0, 0);
  placeStage();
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
function placeStage() {
  const s = $('slot').getBoundingClientRect(), p = $('stage').getBoundingClientRect(), small = phone.matches;
  stage.titleAt = { x: p.x, y: s.y + (small ? 62 : 10) };
  stage.layout({ w: innerWidth, h: innerHeight, slot: { x: s.x, y: s.y, w: s.width, h: s.height }, wide: !small || side.matches, hero: small && !side.matches, edge: p.right });
}
// Clearing the board carries the world from act to act; each new act is named once per run.
// FEVER only gives a glimpse of the finale: a held charge must not skip the acts in between.
function followAct(now) {
  stage.world.setProgress(game.progress, game.state === 'won' || (game.state === 'playing' && now < feverUntil));
  if (game.state !== 'playing' && game.state !== 'won') return;
  const next = actAt(game.progress, game.state === 'won');
  if (next === actNow) return;
  const first = actNow < 0;
  actNow = next;
  if (seen.has(next)) return;
  seen.add(next);
  stage.actTitle(now, next, T().acts[track.id][next], T().actNo[next]);
  if (!first && game.state === 'playing') audio.transition();
}
function act(kind, i, onBeat) {
  if (i < 0 || !game.live) return;
  const fresh = game.state === 'ready';
  const event = kind === 'lock' && !game.open[i] ? game.lock(i) : game.sweep(i, !fresh && onBeat);
  if (event.type === 'none') return;
  if (fresh && event.type === 'open') { audio.start(); $('hint').classList.add('gone'); }
  handle(event, performance.now());
}
function scan() {
  if (!game.fever || game.state !== 'playing') return;
  audio.laser();
  const t = performance.now();
  feverUntil = Math.max(feverUntil, t + beatMs() * 8); // the light show outlives the charge by two bars
  handle(game.scan(), t);
}
function handle(event, t) {
  board.play(event, t);
  const { heart, slot, hero } = stage, big = hero ? 25 : stage.wide ? Math.min(58, 26 + slot.h * 0.09) : Math.min(31, 16 + slot.h * 0.08);
  // One headline at a time; a bigger moment is never covered by a smaller one. On phones it runs across her chest, below the face.
  const shout = (text, { weight = 1, ...options } = {}) => {
    if (t < shoutEnd && weight < shoutWeight) return;
    shoutWeight = weight; shoutEnd = t + (options.life || 820);
    stage.callout(t, text, { key: 'shout', x: heart.x, y: slot.y + slot.h * (hero ? 0.85 : 0.66), size: big, ...(hero && { rise: 8, tilt: -0.05 }), ...options });
  };
  if (event.type === 'open') {
    const n = event.cells.length;
    if (!event.scan) {
      audio.sweep(n, event.onBeat);
      if (event.onBeat) {
        const p = board.centre(event.origin);
        stage.callout(t, 'ON BEAT +50', { x: p.x, y: p.y - board.cell / board.dpr * 0.95, size: 15, life: 560, rise: 16, tilt: -0.05, key: 'beat', plate: true });
      }
    }
    if (!event.win && !event.feverStart) {
      if (n >= 14) shout('PERFECT!', { size: big * 1.15, weight: 2 });
      else if (n >= 5) shout('GREAT!');
      else if (event.combo && event.combo % 8 === 0 && !event.scan) shout(`CHAIN ×${event.combo}!`);
    }
    const side = event.scan ? 0 : strikes++ % 2; // left and right take turns
    if (n >= 5) {
      if (!event.scan) character.trigger('COMBO_SMASH', t, { power: Math.min(1, n / 24), side, to: board.centre(event.origin) });
      stage.burst(t, heart.x, heart.y, Math.min(34, 10 + n), 420, undefined, true);
      stage.ring(t, heart.x, heart.y, slot.h * 0.55, track.colors[1], 620, true); stage.ring(t + 90, heart.x, heart.y, slot.h * 0.7, track.colors[2], 620, true);
      stage.rim(t, 0.35 + 0.4 * Math.min(1, n / 24));
      if (!event.win) feedFever(t, event.cells);
    } else if (!event.scan) character.trigger(side ? 'STRIKE_RIGHT' : 'STRIKE_LEFT', t);
    if (!event.scan) stage.arc(t, board.centre(event.origin), Math.min(1, n / 24));
    if (event.feverStart) {
      audio.riser(); character.trigger('FEVER_DANCE', t);
      feverUntil = t + beatMs() * 16;
      stage.burst(t, heart.x, heart.y, 60, 620, RAINBOW, true); stage.ring(t, heart.x, heart.y, slot.h * 0.9, '#FFFFFF', 800, true);
      shout('FEVER MODE!!', { size: big * 1.1, life: 1500, weight: 3 });
    }
  } else if (event.type === 'lock') { audio.lock(true); character.trigger('FLAG_WINK', t, { to: board.centre(event.i) }); } else if (event.type === 'unlock') audio.lock(false);
  if (event.type === 'scan') { const p = board.centre(event.i); setTimeout(() => { stage.ring(performance.now(), p.x, p.y, 70, '#FFFFFF', 520); audio.lock(true); }, 420); }
  if (event.type === 'scan' || event.scan) { { const r = canvas.getBoundingClientRect(); character.trigger('FEVER_SCAN_ULT', t, { area: { x: r.x, y: r.y, w: r.width, h: r.height } }); } shout('LOCK ON!', { weight: 3 }); }
  if (event.type === 'miss') {
    const p = board.centre(event.i);
    stage.calls.length = 0; stage.title = null; // nothing cheers over a broken beat
    audio.miss(); character.trigger('MISS_RECOIL', t); stage.shake(16, t); stage.shatter(t, p.x, p.y);
    $('broken').hidden = false;
    announce(T().missed);
  }
  if (event.win) {
    audio.win(); character.trigger('VICTORY_ENCORE', t); stage.confetti(t);
    shout('STAGE CLEAR!', { life: 1500, size: big * 1.05, weight: 4 });
    const old = save.best[track.id]?.score || 0;
    game.newBest = game.score > old;
    if (game.newBest) { save.best[track.id] = { score: game.score, rank: game.result.rank, time: Math.round(game.elapsed) }; store(); }
    game.best = Math.max(old, game.score);
    $('best').textContent = game.best.toLocaleString('en-US');
    resultTimer = setTimeout(() => { fillResult(); $('result').hidden = false; $('next').focus({ preventScroll: true }); }, 1500);
  }
  // Every move is answered by the world behind it, starting from the tile that was touched.
  const n = event.cells?.length || 0;
  const kind = event.win ? 'win' : event.type === 'miss' ? 'miss' : event.type === 'scan' || event.scan ? 'scan' : event.type === 'lock' ? 'lock' : event.type === 'open' ? (n >= 5 ? 'chain' : 'open') : '';
  if (kind) {
    const p = board.centre(event.origin ?? event.i);
    stage.react(kind, t, { x: p.x, y: p.y, power: Math.min(1, n / 24) });
  }
  audio.setProgress(game.progress, game.fever);
  refresh(); showLayers();
}
function fillResult() {
  const t = T(), r = game.result;
  $('rank').textContent = r.rank; $('rank').classList.toggle('long', r.rank.length > 1);
  $('resultTrack').textContent = `${track.name} · ${t[track.level]}`;
  $('total').textContent = r.score.toLocaleString('en-US');
  $('newBest').hidden = !game.newBest;
  const rows = [[t.time, clock(r.time)], [t.maxCombo, `×${r.combo}`], ['ON BEAT', `×${game.beats}`], [t.bonusLocks, `+${r.bonus.locks}`], [t.bonusTime, `+${r.bonus.time}`], [t.bonusPure, `+${r.bonus.pure}`], [t.best, game.best.toLocaleString('en-US')]];
  $('resultStats').replaceChildren(...rows.filter(([, v]) => v !== '+0').flatMap(([k, v]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k; dd.textContent = v;
    return [dt, dd];
  }));
  $('pure').hidden = !r.pure;
}
const barSpring = new Spring(38, 0.17);
let roll = null, filling = false; // score run-up; beads on their way to the FEVER bar
function showMeter() { $('meter').style.transform = `scaleX(${game.meter / 100})`; }
/** Beads fly from the opened tiles into the FEVER bar, which only fills and shakes when they hit it. */
function feedFever(t, cells) {
  const r = $('fever').firstElementChild.getBoundingClientRect(), many = Math.min(7, 2 + Math.floor(cells.length / 4));
  const from = Array.from({ length: many }, (_, i) => board.centre(cells[Math.floor((i + 0.5) * cells.length / many)].i));
  filling = stage.feed(t, from, { x: r.x + r.width * Math.max(0.06, Math.min(0.96, game.meter / 100)), y: r.y + r.height / 2 }, (i) => {
    if (!i) { filling = false; showMeter(); }
    barSpring.kick(i ? 13 : 34);
  });
}
function restart(el, name) { el.classList.remove(name); void el.offsetWidth; el.classList.add(name); }
function refresh() {
  $('mines').textContent = game.minesLeft;
  if (!filling) showMeter();
  $('fever').firstElementChild.setAttribute('aria-valuenow', Math.round(game.meter));
  $('fever').classList.toggle('on', game.fever);
  $('feverText').textContent = game.fever ? 'FEVER MODE!!  ×2' : 'FEVER';
  $('scan').disabled = !game.fever || game.state !== 'playing';
  $('scan').classList.toggle('ready', !$('scan').disabled);
  const c = $('combo'), text = `×${game.combo}`;
  if ($('comboValue').textContent !== text) {
    if (game.combo) {
      $('comboValue').textContent = text;
      c.style.setProperty('--tilt', `${((Math.random() - 0.5) * 16).toFixed(1)}deg`);
      restart(c, 'pop');
      if ([10, 25, 50].includes(game.combo)) {
        restart(c, 'blaze');
        const r = c.getBoundingClientRect(), t = performance.now();
        track.colors.forEach((color, i) => stage.ring(t + i * 70, r.x + r.width / 2, r.y + r.height / 2, 70 + i * 26, color, 520));
        stage.rim(t, 0.8);
      }
    }
  }
  c.classList.toggle('on', game.combo > 1);
}
function showLayers() {
  const n = game && game.state === 'playing' ? audio.active : 0;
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
    held.done = true; board.press = -1;
    act('lock', i, onBeat); if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(18);
  }); }, HOLD);
});
function endTouch() {
  clearTimeout(touch?.timer);
  if (touch && !touch.done) stage.setCharge(null);
  touch = null; board.press = -1;
}
// The performer watches the pointer wherever it is.
for (const kind of ['pointermove', 'pointerdown']) addEventListener(kind, (e) => character.look(e.clientX, e.clientY), { passive: true });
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
for (const type of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'click', 'keydown']) addEventListener(type, () => {
  if (type === 'pointerdown' || type === 'keydown') asleep = !audio.awake;
  audio.unlock();
}, { capture: true, passive: true });
addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll

const dialogOpen = () => $('rules').open || $('binds').open;
const STEPS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || dialogOpen()) return;
  const key = keyOf(e), action = actionOf(save.keys, key), at = document.activeElement;
  if (key === 'escape') {
    if ($('deck').classList.contains('open')) { openDeck(false); $('pick').focus(); } else $('result').hidden = true;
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
$('review').onclick = () => { $('result').hidden = true; canvas.focus({ preventScroll: true }); };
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
addEventListener('scroll', () => placeStage(), { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause(); else { last = performance.now(); audio.resume(); } });

// ---- frame loop ---------------------------------------------------------------------------------
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  character.paused = dialogOpen();
  if (!character.paused) game.tick(dt);
  const beat = audio.getBeat(), ph = audio.getBeatPhase();
  const show = game.state !== 'lost' && (game.fever || now < feverUntil || game.state === 'won');
  if (show !== feverOn) {
    feverOn = show;
    if (!show && game.state === 'playing') character.trigger('IDLE_GROOVE', now);
  }
  const live = game.state === 'playing';
  followAct(now);
  stage.draw(now, dt, { beat, spectrum: audio.getSpectrum(), fever: show, energy: live ? 0.35 + game.progress * 0.65 : game.state === 'won' ? 1 : 0.2 });
  board.draw(now, ph, { fever: show, onBeat: live && isOnBeat(ph) });
  const o = stage.shakeOffset(now);
  app.style.transform = o ? `translate(${o.x.toFixed(1)}px,${o.y.toFixed(1)}px)` : '';
  if (roll?.to !== game.score && shownScore !== game.score) { roll = { from: shownScore, to: game.score, t: now }; restart($('score'), 'lit'); }
  if (shownScore !== game.score) {
    const k = save.calm ? 1 : Math.min(1, Math.max(0, (now - roll.t) / 240));
    shownScore = Math.round(roll.from + (roll.to - roll.from) * (1 - (1 - k) ** 3));
    $('score').textContent = shownScore.toLocaleString('en-US');
  } else if (!game.score && $('score').textContent !== '0') $('score').textContent = '0';
  if (barSpring.x || barSpring.v) {
    const x = barSpring.step(0, dt), bar = $('fever').firstElementChild;
    if (Math.abs(x) < 0.004 && Math.abs(barSpring.v) < 0.2) barSpring.set(0);
    bar.style.scale = barSpring.x ? `${(1 + x * 0.025).toFixed(4)} ${(1 - x * 0.24).toFixed(4)}` : '';
    bar.style.translate = barSpring.x ? `${(x * 7).toFixed(2)}px 0` : '';
  }
  if (Math.floor(game.elapsed) !== second) { second = Math.floor(game.elapsed); $('time').textContent = clock(second); }
  if (game.fever || pulseOn) { pulseOn = game.fever; $('scan').style.setProperty('--pulse', game.fever ? Math.exp(-ph * 4).toFixed(2) : 0); }
}

applyLanguage();
newGame(TRACKS[save.track] ? save.track : 0);
if (params.has('qa')) globalThis.__nbs = { get game() { return game; }, audio, stage, board, character, act, scan, deduce, get zoom() { return zoom; }, get touch() { return touch; } };
requestAnimationFrame(frame);
