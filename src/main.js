import { TRACKS, Game, isOnBeat, deduce } from './engine.js';
import { AudioEngine } from './audio.js';
import { BoardView } from './board.js';
import { Stage } from './stage.js';
import { STRINGS } from './i18n.js';

const $ = (id) => document.getElementById(id);
const app = $('app'), canvas = $('board'), area = $('area');
const params = new URLSearchParams(location.search);
const KEY = 'neon-beat-sweeper';
const RAINBOW = ['#FF8AC4', '#FFE66B', '#7CF7C4', '#7ED9FF', '#C4A2FF'];

// Storage can be blocked inside an iframe, so the game never depends on it.
const save = { best: {}, lang: /^zh/i.test(navigator.language) ? 'zh' : 'en', volume: 0.8, muted: false, calm: matchMedia('(prefers-reduced-motion: reduce)').matches, track: 0 };
try { Object.assign(save, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* private mode */ }
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* private mode */ } };

const loadImage = (name) => new Promise((ok, fail) => {
  const img = new Image();
  img.onload = () => ok(img); img.onerror = () => fail(new Error(`missing art: ${name}`));
  img.src = new URL(`../assets/art/mascot_${name}.png`, import.meta.url).href;
});

const [groove, fever, miss] = await Promise.all(['groove', 'fever', 'miss'].map(loadImage));
await Promise.race([
  Promise.all([document.fonts.load('italic 900 20px "NBS Kanit"'), document.fonts.load('600 14px "NBS Kanit"'), document.fonts.load('16px "NBS Display CN"', '节')]),
  new Promise((ok) => setTimeout(ok, 2500)),
]).catch(() => {});

const audio = new AudioEngine();
const board = new BoardView(canvas);
const stage = new Stage($('back'), $('fx'), { groove, fever, miss });

let game, track, mode = 'sweep', touch = null, last = performance.now(), feverUntil = 0, shownScore = 0, resultTimer = 0, feverOn = false, second = -1, pulseOn = false, shoutEnd = 0, shoutWeight = 0;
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
  $('tracks').setAttribute('aria-label', t.trackLabel);
  $('layers').setAttribute('aria-label', t.layersLabel);
  canvas.setAttribute('aria-label', t.boardLabel);
  $('tracks').replaceChildren(...TRACKS.map((tr, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'track'; b.dataset.track = tr.id;
    b.style.setProperty('--t', tr.colors[0]);
    b.setAttribute('aria-pressed', String(tr === track));
    b.innerHTML = `<span class="track-no">0${i + 1}</span><span class="track-name">${tr.name}</span><span class="track-info"><span class="bpm">${tr.bpm} BPM · </span>${t[tr.level]} ${tr.cols}×${tr.rows}</span>`;
    b.onclick = () => { newGame(i); canvas.focus({ preventScroll: true }); };
    return b;
  }));
  $('layers').replaceChildren(...t.layers.map((name, i) => {
    const s = document.createElement('span');
    s.className = 'layer'; s.textContent = name; s.style.setProperty('--mix', `${i * 25}%`);
    return s;
  }));
  $('ruleList').replaceChildren(...[1, 2, 3, 4, 5, 6].flatMap((n) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    [dt.textContent, dd.textContent] = t[`rule${n}`];
    return [dt, dd];
  }));
  $('keys').replaceChildren(...t.keys.map(([key, label]) => {
    const s = document.createElement('span'), k = document.createElement('kbd');
    k.textContent = key; s.append(k, label);
    return s;
  }));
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
function setMode(next) {
  mode = next;
  for (const b of $('modes').children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
}

// ---- game flow ----------------------------------------------------------------------------------
function newGame(index = TRACKS.indexOf(track)) {
  const changed = track !== TRACKS[index];
  track = TRACKS[index];
  clearTimeout(resultTimer);
  game = new Game(track, params.has('qa') && params.has('seed') ? Number(params.get('seed')) : undefined);
  shownScore = 0; feverUntil = shoutEnd = 0; second = -1; touch = null;
  $('result').hidden = $('broken').hidden = true;
  $('hint').classList.remove('gone');
  stage.clearEffects(); stage.setPose('groove', performance.now());
  audio.stop(); audio.setTrack(track); audio.setProgress(0, false);
  board.reset(game);
  if (changed) {
    save.track = index; store();
    stage.setTrack(track);
    track.colors.forEach((c, i) => document.documentElement.style.setProperty(`--c${i + 1}`, c));
    for (const b of $('tracks').children) b.setAttribute('aria-pressed', String(b.dataset.track === track.id));
  }
  if (track.id === 'starlight') document.documentElement.style.setProperty('--c3', '#C9B3FF'); // lighter violet, for text contrast
  $('best').textContent = (save.best[track.id]?.score || 0).toLocaleString('en-US');
  layout(); refresh(); showLayers();
}
function layout() {
  if (!game) return;
  app.style.transform = '';
  const wide = innerWidth > 860;
  const w = area.clientWidth;
  const h = wide ? area.clientHeight : Infinity;
  board.layout(Math.floor(Math.max(240, Math.min(w, h * track.cols / track.rows))));
  document.documentElement.style.setProperty('--board-w', canvas.style.width);
  placeStage(wide);
}
function placeStage(wide = innerWidth > 860) {
  const s = $('slot').getBoundingClientRect(), p = $('stage').getBoundingClientRect();
  stage.layout({ w: innerWidth, h: innerHeight, slot: { x: s.x, y: s.y, w: s.width, h: s.height }, wide, edge: p.right });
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
  feverUntil = t + beatMs() * 8; // the light show outlives the charge by two bars
  handle(game.scan(), t);
}
function handle(event, t) {
  board.play(event, t);
  const { heart, slot } = stage, big = Math.min(58, 26 + slot.h * 0.09);
  // One headline at a time; a bigger moment is never covered by a smaller one.
  const shout = (text, { weight = 1, ...options } = {}) => {
    if (t < shoutEnd && weight < shoutWeight) return;
    shoutWeight = weight; shoutEnd = t + (options.life || 820);
    stage.callout(t, text, { key: 'shout', x: heart.x, y: slot.y + slot.h * 0.66, size: big, ...options });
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
    if (n >= 5) {
      stage.excite(Math.min(1, n / 24)); stage.burst(t, heart.x, heart.y, Math.min(34, 10 + n), 420);
      stage.ring(t, heart.x, heart.y, slot.h * 0.55, track.colors[1]); stage.ring(t + 90, heart.x, heart.y, slot.h * 0.7, track.colors[2]);
    } else stage.excite(0.12);
    if (event.feverStart) {
      audio.riser(); stage.setPose('fever', t); stage.excite(1);
      stage.burst(t, heart.x, heart.y, 60, 620, RAINBOW); stage.ring(t, heart.x, heart.y, slot.h * 0.9, '#FFFFFF', 800);
      shout('FEVER MODE!!', { size: big * 1.1, life: 1500, weight: 3 });
    }
  } else if (event.type === 'lock') { audio.lock(true); } else if (event.type === 'unlock') audio.lock(false);
  if (event.type === 'scan') { const p = board.centre(event.i); setTimeout(() => { stage.ring(performance.now(), p.x, p.y, 70, '#FFFFFF', 520); audio.lock(true); }, 420); }
  if (event.type === 'scan' || event.scan) { stage.excite(1); shout('LOCK ON!', { weight: 3 }); }
  if (event.type === 'miss') {
    const p = board.centre(event.i);
    audio.miss(); stage.setPose('miss', t); stage.shake(16, t); stage.shatter(t, p.x, p.y);
    $('broken').hidden = false;
    announce(T().missed);
    if (innerWidth <= 860) scrollTo({ top: 0, behavior: 'smooth' });
  }
  if (event.win) {
    audio.win(); stage.setPose('fever', t); stage.excite(1); stage.confetti(t);
    shout('STAGE CLEAR!', { life: 1500, size: big * 1.05, weight: 4 });
    const old = save.best[track.id]?.score || 0;
    game.newBest = game.score > old;
    if (game.newBest) { save.best[track.id] = { score: game.score, rank: game.result.rank, time: Math.round(game.elapsed) }; store(); }
    game.best = Math.max(old, game.score);
    $('best').textContent = game.best.toLocaleString('en-US');
    resultTimer = setTimeout(() => { fillResult(); $('result').hidden = false; $('next').focus({ preventScroll: true }); }, 1500);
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
function refresh() {
  $('mines').textContent = game.minesLeft;
  $('meter').style.transform = `scaleX(${game.meter / 100})`;
  $('fever').firstElementChild.setAttribute('aria-valuenow', Math.round(game.meter));
  $('fever').classList.toggle('on', game.fever);
  $('feverText').textContent = game.fever ? 'FEVER MODE!!  ×2' : 'FEVER';
  $('scan').disabled = !game.fever || game.state !== 'playing';
  $('scan').classList.toggle('ready', !$('scan').disabled);
  const c = $('combo'), text = `×${game.combo}`;
  if ($('comboValue').textContent !== text) {
    $('comboValue').textContent = game.combo ? text : $('comboValue').textContent;
    c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop');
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
    if (e.button === 2) act('lock', i, onBeat); else if (e.button === 0) { board.press = i; act(mode, i, onBeat); }
    return;
  }
  clearTimeout(touch?.timer);
  board.press = i;
  touch = { i, x: e.clientX, y: e.clientY, onBeat, timer: setTimeout(() => {
    if (!touch) return;
    touch = null; board.press = -1;
    act('lock', i, onBeat); navigator.vibrate?.(18);
  }, 360) };
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') board.hover = board.cellAt(e.clientX, e.clientY);
  else if (touch && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) > 12) { clearTimeout(touch.timer); touch = null; board.press = -1; }
});
canvas.addEventListener('pointerup', (e) => {
  board.press = -1;
  if (e.pointerType === 'mouse' || !touch) return;
  clearTimeout(touch.timer);
  const { i, onBeat } = touch; touch = null;
  act(mode, i, onBeat);
});
canvas.addEventListener('pointercancel', () => { clearTimeout(touch?.timer); touch = null; board.press = -1; });
canvas.addEventListener('pointerleave', () => { board.hover = board.press = -1; });
// Browsers only let sound start from a real gesture: a mouse press, a finger lifting, or a key.
addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') audio.unlock(); }, true);
addEventListener('pointerup', () => audio.unlock(), true);
addEventListener('keydown', () => audio.unlock(), true);
addEventListener('contextmenu', (e) => e.preventDefault());

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || $('rules').open) return;
  const key = e.key.toLowerCase();
  if (key === 'r') { newGame(); canvas.focus({ preventScroll: true }); return; }
  if (!$('result').hidden) { if (key === 'escape') $('result').hidden = true; return; }
  if (key === 'f') return scan();
  const free = document.activeElement === canvas || document.activeElement === document.body;
  if (!free) return;
  const step = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
  if (step) {
    e.preventDefault();
    const c = board.cursor < 0 ? Math.floor(game.size / 2) : board.cursor;
    const x = c % track.cols + (board.cursor < 0 ? 0 : step[0]), y = Math.floor(c / track.cols) + (board.cursor < 0 ? 0 : step[1]);
    if (x >= 0 && y >= 0 && x < track.cols && y < track.rows) board.cursor = y * track.cols + x;
    describe(board.cursor);
  } else if ((key === ' ' || key === 'enter' || key === 'x') && board.cursor >= 0) {
    e.preventDefault();
    if (e.repeat) return;
    act(key === 'x' ? 'lock' : 'sweep', board.cursor, isOnBeat(phase()));
    if (game.state !== 'lost') describe(board.cursor);
  }
});

$('modes').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); });
$('scan').onclick = scan;
$('retry').onclick = $('brokenRetry').onclick = $('again').onclick = () => { newGame(); canvas.focus({ preventScroll: true }); };
$('next').onclick = () => { newGame((TRACKS.indexOf(track) + 1) % TRACKS.length); canvas.focus({ preventScroll: true }); };
$('review').onclick = () => { $('result').hidden = true; canvas.focus({ preventScroll: true }); };
$('lang').onclick = () => { save.lang = save.lang === 'zh' ? 'en' : 'zh'; store(); applyLanguage(); };
$('mute').onclick = () => { if (save.volume === 0) { save.volume = 0.8; save.muted = false; } else save.muted = !save.muted; store(); applySettings(); };
$('volume').oninput = (e) => { save.volume = e.target.value / 100; save.muted = false; store(); applySettings(); };
$('motion').onclick = () => { save.calm = !save.calm; store(); applySettings(); };
$('help').onclick = () => $('rules').showModal();
$('rulesClose').onclick = () => $('rules').close();
$('rules').onclick = (e) => { if (e.target === $('rules')) $('rules').close(); };

let resizing = 0;
addEventListener('resize', () => { cancelAnimationFrame(resizing); resizing = requestAnimationFrame(layout); });
addEventListener('scroll', () => placeStage(), { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause(); else { last = performance.now(); audio.resume(); } });

// ---- frame loop ---------------------------------------------------------------------------------
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  if (!$('rules').open) game.tick(dt);
  const beat = audio.getBeat(), ph = audio.getBeatPhase();
  const show = game.state !== 'lost' && (game.fever || now < feverUntil || game.state === 'won');
  if (show !== feverOn) {
    feverOn = show;
    if (!show && game.state === 'playing') stage.setPose('groove', now);
  }
  const live = game.state === 'playing';
  stage.draw(now, dt, { beat, spectrum: audio.getSpectrum(), fever: show, energy: live ? 0.35 + game.progress * 0.65 : game.state === 'won' ? 1 : 0.2 });
  board.draw(now, ph, { fever: show, onBeat: live && isOnBeat(ph) });
  const o = stage.shakeOffset(now);
  app.style.transform = o ? `translate(${o.x.toFixed(1)}px,${o.y.toFixed(1)}px)` : '';
  if (shownScore !== game.score) {
    shownScore = Math.abs(game.score - shownScore) < 2 ? game.score : Math.round(shownScore + (game.score - shownScore) * Math.min(1, dt * 14));
    $('score').textContent = shownScore.toLocaleString('en-US');
  } else if (!game.score && $('score').textContent !== '0') $('score').textContent = '0';
  if (Math.floor(game.elapsed) !== second) { second = Math.floor(game.elapsed); $('time').textContent = clock(second); }
  if (game.fever || pulseOn) { pulseOn = game.fever; $('scan').style.setProperty('--pulse', game.fever ? Math.exp(-ph * 4).toFixed(2) : 0); }
}

applyLanguage();
newGame(TRACKS[save.track] ? save.track : 0);
if (params.has('qa')) globalThis.__nbs = { get game() { return game; }, audio, stage, board, act, scan, deduce };
requestAnimationFrame(frame);
