// Plays the game in a real Chrome with real mouse, touch and key events.
//   node tests/e2e.test.mjs [folder with index.html] [--shots folder] [--only part-of-a-scenario-name]
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve, launch, nextMove, sleep } from './browser.mjs';
import { benchmark, tracks } from './performance.mjs';

const args = process.argv.slice(2), option = (name) => { const at = args.indexOf(name); return at < 0 ? '' : args.splice(at, 2)[1]; };
const shots = option('--shots') && resolve(process.argv[process.argv.indexOf('--shots') + 1]), only = option('--only');
const skipPerf = args.includes('--skip-perf');
if (skipPerf) args.splice(args.indexOf('--skip-perf'), 1);
const root = resolve(args[0] || new URL('..', import.meta.url).pathname.split('/').map(decodeURIComponent).join('/'));
if (shots) await mkdir(shots, { recursive: true });

let passed = 0; const failures = [];
const server = await serve(root), chrome = await launch();
const DESKTOP = { width: 1280, height: 800, scale: 2 };
const state = () => { const { game } = __nbs; return { state: game.state, opened: game.open.reduce((a, b) => a + b, 0), flags: game.flag.reduce((a, b) => a + b, 0), score: game.score, combo: game.combo, meter: game.meter, fever: game.fever, scans: game.scans, mines: game.track.mines, id: game.track.id, first: game.first, advance: game.advance, act: __nbs.stage.world.act }; };
const overflow = () => ({ inner: innerWidth, scroll: document.documentElement.scrollWidth, out: [...document.querySelectorAll('#app *')].filter((e) => { if (e.id === 'board' && document.getElementById('zoom').getAttribute('aria-pressed') === 'true') return false; /* #area clips the zoomed board */ const r = e.getBoundingClientRect(); return r.width > 1 && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.id || e.className).slice(0, 5) });

// Everything the player must reach is on one screen, clear of the notch and the home bar.
const screen = (top, bottom) => ({ scroll: document.documentElement.scrollHeight - innerHeight, out: [document.getElementById('pick').offsetWidth ? 'pick' : 'tracks', 'score', 'mines', 'time', 'area', 'modes', 'scan', 'retry'].filter((id) => { const r = document.getElementById(id).getBoundingClientRect(); return !r.width || r.top < top - 0.5 || r.bottom > innerHeight - bottom + 0.5; }) });
// On a phone the two strips of stage have the same height, between the controls.
const roomy = async (page, ok, low, high) => {
  const s = await page.run(() => {
    const { g } = __nbs.stage, b = g.board;
    return { top: g.top, above: b.y - g.top, below: g.floor - b.y - b.s, board: b.s, dx: g.cx - innerWidth / 2 };
  });
  ok('stage is symmetric below one slim bar', Math.abs(s.above - s.below) < 2 && s.top <= 60 && s.above >= low && s.above <= high, s);
  ok('the board uses the width', s.board >= 340 && Math.abs(s.dx) <= 1, s);
};
const thumbs = () => Math.min(...[...document.querySelectorAll('#modes button, #scan, #retry')].map((e) => e.getBoundingClientRect().height));

const record = () => {
  const { stage, audio } = __nbs;
  const log = globalThis.__log = { acts: [], plans: [], wakes: [], moves: [], flips: 0, born: [], maxRings: 0, cuts: 0, maxWaves: 0, blooms: [] };
  const wrap = (o, k, note) => { const f = o[k]; o[k] = function (...a) { note(...a); return f.apply(this, a); }; };
  wrap(stage.world, 'setAct', (act, beat) => log.acts.push({ act, beat, actual: audio.getBeat(), advance: __nbs.game.advance }));
  wrap(audio, 'setAct', (act, beat) => log.plans.push({ act, beat, actual: audio.getBeat() }));
  wrap(audio, 'setHush', (amount, wake) => { if (!amount) log.wakes.push({ wake, actual: audio.getBeat() }); });
  for (const kind of ['first', 'open', 'band', 'flag', 'fever', 'miss', 'bow']) wrap(stage, kind, () => log.moves.push(kind));
  wrap(__nbs.board, 'bloom', i => log.blooms.push(i));
  wrap(stage.world, 'draw', () => { if (stage.world.flip) log.flips++; });
  const draw = stage.draw;
  stage.draw = function (...args) {
    const v = draw.apply(this, args);
    log.maxWaves = Math.max(log.maxWaves, this.field.waves.length);
    log.maxRings = Math.max(log.maxRings, this.rings.length);
    const r = this.rings.at(-1);
    if (r && this.finale) log.cuts = Math.max(log.cuts, this.rings.length);
    if (r && !this.finale && r.born !== log.born.at(-1)?.beat)
      log.born.push({ beat: r.born, area: r.shape.area, at: this.beat, cached: r.shape === args[2].shape });
    return v;
  };
};

async function scenario(name, options, seed, body) {
  if (only && !name.includes(only)) return;
  const page = await chrome.page(options);
  const ok = (label, value, detail = '') => { if (value) passed++; else failures.push(`${name}: ${label} ${JSON.stringify(detail)}`); };
  const cell = (i) => page.run((n) => __nbs.board.centre(n), i);
  const move = async (m) => {
    const c = await cell(m.i), lock = m.kind === 'lock';
    if (options.mobile) await page.tap(c.x, c.y, lock ? 420 : 0); else await page.click(c.x, c.y, lock ? 'right' : 'left');
  };
  const kit = {
    page, ok, cell, move, state: () => page.run(state),
    shot: async (file) => { if (shots) await writeFile(join(shots, file), await page.shot()); },
    press: async (selector) => { const p = await page.run((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, selector); if (options.mobile) await page.tap(p.x, p.y); else await page.click(p.x, p.y); await sleep(60); await kit.settle(); },
    /** The curtain has left: the new game is on and nothing covers it. */
    settle: () => page.until(() => !document.getElementById('wipe').getAnimations().length),
    /** Picks track k (1–3); on a phone through the button in the top bar. */
    track: async (k) => { if (await page.run(() => document.getElementById('pick').offsetWidth > 0)) { await kit.press('#pick'); await sleep(260); } await kit.press(`.track:nth-child(${k})`); },
    /** Logic-only play until `stop` is true or the game ends. */
    play: async (stop = () => false, gap = 15) => { for (let n = 0; n < 400; n++) { const m = await page.run(nextMove); if (!m) return n; if (m.kind === 'stuck') throw new Error('board needs a guess'); await move(m); await sleep(gap); if (stop(await page.run(state))) return n; } throw new Error('too many moves'); },
    fits: async (label) => { const o = await page.run(overflow); ok(`${label}: no sideways overflow`, o.inner === options.width && o.scroll <= o.inner && !o.out.length, o); },
  };

  try {
    if (options.throttle) await page.send('Emulation.setCPUThrottlingRate', { rate: options.throttle });
    page.url = server.url + '?qa&seed=' + seed;
    await page.goto(page.url);
    if (options.throttle) await page.send('Emulation.setCPUThrottlingRate', { rate: options.throttle });
    if (!name.startsWith('Frame rate')) await page.run(record);
    await sleep(250);
    await body(kit);
  } catch (e) { failures.push(name + ' ' + e.stack); }
  ok('no errors, warnings or failed requests', !page.problems.length, page.problems.slice(0, 5));
  ok('no external requests', !page.external.length, page.external.slice(0, 5));
  console.log('  done ' + name);
  await page.close().catch(() => {});
}


// Read the real painted pixels from a throwaway canvas. Keep the accelerated
// display surfaces independent of the test's repeated readbacks.
const pixels = async () => {
  const { NUMBER_COLORS } = await import('./src/board.js');
  const { stage, board, game } = __nbs;
  const read = source => {
    const q = new OffscreenCanvas(source.width, source.height);
    const c = q.getContext('2d', { willReadFrequently: true });
    c.drawImage(source, 0, 0);
    return c.getImageData(0, 0, q.width, q.height).data;
  };
  const value = (p, i) => (p[i] << 16) + (p[i+1] << 8) + p[i+2];
  const back = read(stage.back), frame = read(board.canvas), w = stage.back.width;
  const ink = 0x0b0420, paper = parseInt(game.track.colors[0].slice(1), 16);
  let dark = 0, tone = 0, total = 0;
  for (let i = 0; i < back.length; i += 28) {
    const x = value(back, i);
    dark += Number(x === ink); tone += Number(x === paper); total++;
  }
  const quiet = (x, y) => value(back, 4 * (Math.round(x * stage.k) + w * Math.round(y * stage.k))) === ink;
  const { x, y, s } = stage.g.board;
  const strip = [1, 5, 10, 11].every(d => {
    for (let h = 22; h < s - 22; h += 6)
      if (!quiet(x-d,y+h) || !quiet(x+s+d,y+h) || !quiet(x+h,y-d) || !quiet(x+h,y+s+d)) return false;
    return true;
  });
  const { pad, cell } = board;
  const bad = [], ns = new Set(); let hash = 0, count = 0;
  for (let i = 0; i < game.size; i++) if (game.open[i]) {
    const n = game.number[i], rgb = parseInt(NUMBER_COLORS[n].slice(1), 16);
    let well = 0, text = 0, area = 0;
    const x = pad + cell * (i % game.cols), y = pad + cell * Math.floor(i / game.cols);
    for (let v = Math.ceil(cell * .17); v < cell * .83; v++) for (let u = Math.ceil(cell * .17); u < cell * .83; u++) {
      const pixel = value(frame, 4 * ((y + v) * board.canvas.width + (x + u)));
      well += Number(pixel === 0x0d0726); text += Number(pixel === rgb); area++;
      hash = Math.imul(hash ^ pixel, 16777619);
    }
    if (n) ns.add(n);
    if (well / area < .47 || n && text < 3) bad.push({ i, n, text, well, area });
    count++;
  }
  const colours = new Set(), row = Math.round(pad * .5) * board.canvas.width;
  for (let i = 40; i < board.canvas.width - 40; i += 3) colours.add(value(frame, 4 * (row + i)));
  return { strip, dark: dark/total, tone: tone/total, bad, hash, count, ns: [...ns], colours: colours.size };
};

const posterFit = () => {
  const items = [...document.querySelectorAll('#cover, #result button')].map(e => e.getBoundingClientRect());
  return items.every((p,i) => p.width > 10 && p.height > 30 && p.left >= 0 && p.top >= 0 && p.right <= innerWidth + .5 && p.bottom <= innerHeight + .5 &&
    items.slice(i+1).every(q => p.right <= q.left || q.right <= p.left || p.bottom <= q.top || q.bottom <= p.top));
};

const printCheck = async (page, ok) => {
  await page.until(() => __nbs.stage.world.duo && !__nbs.stage.world.flip);
  await sleep(580);
  const p = await page.run(pixels);
  ok('only the two track inks behind the board', p.dark > .1 && p.tone > .09 && p.dark + p.tone > .93, p);
  ok('twelve-pixel quiet zone and rainbow frame', p.strip && p.colours > 20, p);
  ok('all opened wells and number inks are correct', p.count >= 9 && p.ns.length >= 2 && !p.bad.length, p);
  await sleep(520);
  const q = await page.run(pixels);
  ok('two flash frames, then motion beyond the still numbers', await page.run(() => __log.flips === 2 && !__nbs.stage.dirty) &&
    p.hash === q.hash && (p.dark !== q.dark || p.tone !== q.tone), [p, q]);
};


await Promise.all([
  scenario('Candy Pop full clear', DESKTOP, 7, async ({ page, ok, state, shot, play, move, press, fits, track, settle }) => {
    await fits('start');
    ok('starts in Chinese', await page.run(() => document.documentElement.lang === 'zh-CN'));
    await sleep(500); await shot('01_candy_pop_start.png');
    await move(await page.run(nextMove));
    let s = await state();
    ok('first sweep opens at least 3×3', s.state === 'playing' && s.opened >= 9, s);
    ok('audio clock runs', await page.until(() => __nbs.audio.running));
    ok('the first beat sounds', await page.until(() => __nbs.audio.getBeat() > 0)); // a busy sound card can start late
    const beat = await page.run(() => __nbs.audio.getBeat()); await sleep(500);
    const moved = await page.run(() => __nbs.audio.getBeat()) - beat;
    ok('beat clock follows 124 BPM', moved > 0.7 && moved < 2.2, moved);

    ok('energy follows real audio after each layer gain', await page.until(() => __nbs.audio.energy[0] > .05 && __nbs.audio.energy.slice(2).every(v => v < .01)));
    const first = await page.run(() => {
      const { stage: { g, rings, marks }, game, contour } = __nbs;
      return { cx: g.cx, cy: g.cy, s: g.board.s, echo: rings.at(-1)?.shape === contour.of(game), petals: marks.some(m => m.kind === 'petals') };
    });
    ok('centred board and the first downbeat already has the opening contour', Math.abs(first.cx - 640) < 1 && Math.abs(first.cy - 400) < 1 && first.s > 590 && first.echo, first);
    ok('opening did not advance the music', s.first === s.opened && !s.advance && s.act === 1, s);
    await play(s => s.fever);
    await printCheck(page, ok);
    await play();
    s = await state();
    ok('board cleared by logic alone', s.state === 'won' && s.scans === 0, s);
    const end = await page.run(() => ({ age: __nbs.audio.getBeat() - __nbs.bow.from, tracks: __nbs.stage.finale.cuts.length, notes: __nbs.bow.mines.length }));
    ok('the last tap starts a half-beat hold and preserves four cuts', end.age < .5 && end.tracks >= 4 && end.notes === s.mines, end);
    await page.until(() => __nbs.bow?.rung > 0);
    ok('the melody and note stars start in bar two', await page.run(() => __nbs.audio.getBeat() - __nbs.bow.from >= 4 && __nbs.stage.dirty && document.querySelector('#result').hidden));
    await page.until(() => __nbs.bow?.printed);
    ok('all mines have bloomed exactly once by bar three', await page.run(n => new Set(__log.blooms).size === n && __log.blooms.length === n && document.querySelector('#result').hidden, s.mines));
    await page.until(() => !document.querySelector('#result').hidden);
    ok('bar four reveals the sleeve after four contour echoes', await page.run(() => __nbs.audio.getBeat() - __nbs.bow.from >= 12 && __log.cuts === 4 && document.querySelector('#app').inert));
    await page.until(() => !__nbs.bow);
    await page.until(() => !document.getElementById('result').hidden); await sleep(1100);
    const card = await page.run(() => ({ rank: document.getElementById('rank').textContent, pure: !document.getElementById('pure').hidden, total: document.getElementById('total').textContent, best: JSON.parse(localStorage.getItem('neon-beat-sweeper')).best.candy.score, score: __nbs.game.score }));
    ok('S or S+ with PURE badge', /^S\+?$/.test(card.rank) && card.pure, card);

    ok('sleeve and all controls fit', await page.run(posterFit));
    ok('download is a complete 1500 px PNG with a unique run ID', await page.run(() => {
      const a = document.querySelector('#cover');
      return a.width === 1500 && a.height === 1500 && !!a.dataset.edition && a.toDataURL().length > 25000;
    }));
    ok('best score is stored', card.best === card.score && card.score > 0, card);
    await fits('result'); await shot('05_stage_clear_rank_s.png');
    await page.run(() => document.getElementById('lang').click());
    ok('result switches to English', await page.run(() => document.documentElement.lang === 'en' && !/[\u4e00-\u9fff]/.test(document.getElementById('result').innerText)));

    await press('#review');
    ok('can review the final board', await page.run(() => !__nbs.bow && !document.querySelector('#app').inert && !document.querySelector('#area').style.scale && document.querySelector('#result').hidden));
    await sleep(100); await shot('x_result_en.png');
    const dir = await mkdtemp(join(tmpdir(), 'nbs-download-'));
    try {
      const edition = await page.run(() => document.querySelector('#cover').dataset.edition);
      await press('#showCover');
      ok('can return to the very same record', await page.run(id => !document.querySelector('#result').hidden &&
        document.querySelector('#cover').dataset.edition === id, edition));
      await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
      await press('#download');
      const file = join(dir, 'NBS-01-' + edition + '.png');
      let data;
      for (let i = 0; i < 60 && !data; i++) { await sleep(50); data = await readFile(file).catch(() => null); }
      ok('download button saves the displayed PNG byte for byte', data?.readUInt32BE(16) === 1500 && data.readUInt32BE(20) === 1500 &&
        data.toString('base64') === await page.run(() => document.querySelector('#cover').toDataURL().split(',')[1]), data?.length);
    } finally { await rm(dir, { force: true, recursive: true }); }
    await page.key('r', 'KeyR'); await sleep(60); await settle();
    ok('R restarts', (await state()).state === 'ready' && await page.run(() => document.getElementById('result').hidden));
  }),

  scenario('Cyber Pulse scan and miss', DESKTOP, 11, async ({ page, ok, state, shot, play, move, press, cell, fits, track, settle }) => {
    await track(2);
    ok('track switch', (await state()).id === 'cyber');

    await play(s => s.meter >= 30 && s.combo >= 2);
    await fits('midgame');
    const initial = await state();
    await page.until(() => __nbs.breath.hush > .8 && __nbs.audio.hushFilter.frequency.value < 7500);
    const thought = await state();
    ok('a long thought keeps the full run unchanged', initial.combo === thought.combo && initial.meter === thought.meter && initial.score === thought.score && initial.opened === thought.opened, [initial, thought]);
    await move(await page.run(nextMove));
    const wake = await page.run(() => __log.wakes.at(-1));
    ok('input schedules an exact beat for both stage and music', Number.isInteger(wake?.wake) && wake.wake - wake.actual <= 1.1 && wake.wake >= wake.actual, wake);
    await page.until(() => __nbs.breath.hush < .16 && __nbs.audio.hushFilter.frequency.value > 18500);
    await shot('02_cyber_pulse_midgame.png');
    await play(s => s.fever);
    await printCheck(page, ok);
    const before = await state();
    ok('FEVER charges', before.fever && before.meter === 100, before);
    await page.key('f', 'KeyF'); await sleep(350); await shot('x_scan.png');
    let s = await state();
    ok('F spends the charge and solves one cell', !s.fever && s.scans === 1 && s.opened + s.flags > before.opened + before.flags && s.state !== 'lost', { before, s });
    // Right-click twice: lock, then unlock.
    const hidden = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); }), c = await cell(hidden);
    await page.click(c.x, c.y, 'right'); ok('right click locks', await page.run((i) => !!__nbs.game.flag[i], hidden));
    await page.click(c.x, c.y); ok('a locked cell cannot be opened', (await state()).state === 'playing');
    await page.click(c.x, c.y, 'right'); ok('right click unlocks', await page.run((i) => !__nbs.game.flag[i], hidden));
    await page.click(c.x, c.y); await sleep(420);
    s = await state();
    ok('a mine ends the run', s.state === 'lost' && await page.run(() => !document.getElementById('broken').hidden), s);

    ok('a miss clears the stage and cuts the lights', await page.run(() => __nbs.stage.dim > .5 && !__nbs.stage.rings.length && !__nbs.stage.marks.length && __log.moves.includes('miss')));
    await fits('miss'); await shot('04_miss_beat_broken.png');
    await press('#brokenRetry');
    ok('retry button restarts', (await state()).state === 'ready' && await page.run(() => document.getElementById('broken').hidden));
  }),

  scenario('Starlight fever', DESKTOP, 5, async ({ page, ok, state, shot, play, press, cell, fits, track, settle }) => {
    await track(3);
    await play((s) => s.fever && s.opened > 90, 20);

    await printCheck(page, ok); await shot('03_fever_mode_overdrive.png'); await fits('fever');
    ok('FEVER on Starlight', (await state()).fever);
    const chord = await page.run(() => { const { game: g } = __nbs; for (let i = 0; i < g.size; i++) { if (!g.open[i] || !g.number[i]) continue; const x = i % g.cols, near = []; for (let d = -1; d < 2; d++) for (let e = -1; e < 2; e++) { const a = x + d, b = Math.floor(i / g.cols) + e; if ((d || e) && a >= 0 && b >= 0 && a < g.cols && b < g.rows) near.push(b * g.cols + a); } const mines = near.filter((n) => g.mine[n] && !g.flag[n]), safe = near.filter((n) => !g.mine[n] && !g.open[n]); if (safe.length) return { i, mines, safe }; } return null; });
    for (const m of chord.mines) { const c = await cell(m); await page.click(c.x, c.y, 'right'); }
    const c = await cell(chord.i); await page.click(c.x, c.y);
    ok('clicking a satisfied number opens its neighbours', await page.run((safe) => safe.every((i) => __nbs.game.open[i]), chord.safe));
    // Safe clicks on the beat earn the bonus; waiting for the beat never costs anything.
    const beats = await page.run(() => __nbs.game.beats);
    for (let n = 0; n < 6 && await page.run(() => __nbs.game.beats) === beats; n++) {
      const m = await page.run(() => { const g = __nbs.game; return g.open.findIndex((o, i) => !o && !g.mine[i] && !g.flag[i]); }); if (m < 0) break;
      const p = await cell(m); await page.move(p.x, p.y);
      await page.until(() => { const f = __nbs.audio.getBeatPhase(); return f > 0.9 || f < 0.04; }); await page.click(p.x, p.y);
    }
    ok('ON BEAT bonus lands', await page.run(() => __nbs.game.beats) > beats);
    await press('#help'); await sleep(250); ok('rules open', await page.run(() => document.getElementById('rules').open));
    ok('rules fit one screen', await page.run(() => { const r = document.getElementById('rules'), b = r.getBoundingClientRect(); return r.scrollHeight <= r.clientHeight + 1 && b.top >= 0 && b.bottom <= innerHeight; })); await shot('x_rules.png');
    await page.key('Escape'); await sleep(80); await press('#motion');
    ok('reduced motion turns on', await page.run(() => __nbs.board.reduced && __nbs.stage.reduced));
    await press('#mute'); ok('mute is remembered', await page.run(() => JSON.parse(localStorage.getItem('neon-beat-sweeper')).muted));
    await press('#lang'); await sleep(250); ok('English has no Chinese left outside the logo and language switch', await page.run(() => ![...document.querySelectorAll('[data-t], .track, .layer, dt, dd')].some((e) => /[\u4e00-\u9fff]/.test(e.textContent)))); await fits('English'); await shot('x_calm_en.png');
    await page.key('r', 'KeyR'); await sleep(70); await settle(); await page.key('ArrowDown'); await page.key('Enter');
    ok('keyboard play works', (await state()).state === 'playing');
  }),

]);


await Promise.all([
  scenario('Phone 390×844', { width: 390, height: 844, scale: 3, mobile: true }, 7, async ({ page, ok, state, shot, play, press, cell, move, fits, track, settle }) => {
    await fits('start'); await roomy(page, ok, 175, 190);
    await press('#pick'); await sleep(300);
    const menu = await page.run(() => { const d = document.getElementById('deck').getBoundingClientRect(), t = [...document.querySelectorAll('.track')].map((e) => e.getBoundingClientRect()); return { open: document.getElementById('pick').getAttribute('aria-expanded'), n: t.length, low: Math.min(...t.map((r) => r.height)), fit: d.left >= 0 && d.right <= innerWidth && d.bottom <= innerHeight, top: t.every((r) => document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.track')) }; });
    ok('the track menu opens over the stage with three choices', menu.open === 'true' && menu.n === 3 && menu.low >= 44 && menu.fit && menu.top, menu); await fits('track menu'); await shot('10_mobile_390_track_drawer.png');
    const shut = () => page.run(() => document.getElementById('pick').getAttribute('aria-expanded') === 'false' && !document.elementFromPoint(innerWidth / 2, 130)?.closest('.deck'));
    await page.tap(195, 500); await sleep(300); ok('a tap elsewhere closes it', await shut());
    await track(2); await sleep(250); ok('choosing a track starts it and closes the menu', (await state()).id === 'cyber' && await shut()); await track(1);
    for (let n = 0; n < 7; n++) await move(await page.run(nextMove));
    const s = await state(); ok('tap sweeps and long press locks', s.state === 'playing' && s.opened >= 9 && s.flags >= 1, s);
    await sleep(400); await fits('midgame'); await shot('06_mobile_390.png');
    ok('one screen', await page.run(screen, 0, 0).then((o) => o.scroll <= 0 && !o.out.length), await page.run(screen, 0, 0));
    await press('[data-mode="lock"]');
    const target = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); }), c = await cell(target);
    await page.tap(c.x, c.y); ok('LOCK mode locks on tap', await page.run((i) => !!__nbs.game.flag[i], target));
    await press('[data-mode="sweep"]');
    await play(); await page.until(() => !document.getElementById('result').hidden); await page.until(() => !__nbs.bow); ok('the whole cover and controls fit', await page.run(posterFit)); await fits('result'); await shot('x_mobile_result.png');
    await press('#again'); await track(3); await sleep(150); await fits('15×15');
    const cellSize = await page.run(() => __nbs.board.cell / __nbs.board.dpr); ok('15×15 cells stay tappable', cellSize >= 23, cellSize);
    await move(await page.run(nextMove)); await move({ kind: 'sweep', i: await page.run(() => __nbs.game.mine.indexOf(1) < 0 ? __nbs.game.mine.findIndex(Boolean) : __nbs.game.mine.indexOf(1)) });
    await sleep(700); ok('a miss clears the stage', await page.run(() => !__nbs.stage.rings.length && !__nbs.stage.marks.length && __log.moves.includes('miss'))); ok('miss on phone', (await state()).state === 'lost'); await fits('miss'); await shot('x_mobile_miss.png');
  }),

  scenario('Phone 375×667', { width: 375, height: 667, scale: 2, mobile: true }, 7, async ({ page, ok, state, shot, press, cell, move, fits, track, settle }) => {
    const one = async (label) => { await fits(label); const o = await page.run(screen, 0, 0); ok(`${label}: one screen`, o.scroll <= 0 && !o.out.length, o); };
    await one('start'); await roomy(page, ok, 100, 115); ok('thumb row is at least 44 px high', await page.run(thumbs) >= 44, await page.run(thumbs));
    for (let n = 0; n < 9; n++) await move(await page.run(nextMove));
    ok('sound runs after the first touches', await page.run(() => __nbs.audio.ctx?.state) === 'running');
    await sleep(300); await one('midgame'); await shot('09_mobile_375_se.png');
    // Holding fills a ring, slipping away cancels it, holding on locks the star.
    const mine = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); }), c = await cell(mine);
    await page.touch('touchStart', c.x, c.y); await sleep(30); // well inside the 260 ms, also on a busy machine
    await page.touch('touchMove', c.x + 40, c.y + 30); await sleep(330); await page.touch('touchEnd');
    ok('slipping off cancels', await page.run((i) => !__nbs.game.flag[i] && !__nbs.stage.charge, mine) && (await state()).state === 'playing');
    await page.touch('touchStart', c.x, c.y); await sleep(30); ok('holding shows the ring', await page.run(() => !!__nbs.stage.charge)); await shot('x_ring.png'); await sleep(420); await page.touch('touchEnd'); ok('a full ring locks', await page.run((i) => !!__nbs.game.flag[i], mine));
    // 15×15 in the 1.5× view.
    await track(3); await sleep(150); await one('15×15');
    ok('zoom is offered on 15×15', await page.run(() => !document.getElementById('zoom').hidden));
    const small = await page.run(() => __nbs.board.cell / __nbs.board.dpr);
    await press('#zoom'); await sleep(150); await one('zoomed');
    const big = await page.run(() => __nbs.board.cell / __nbs.board.dpr); ok('1.5× makes bigger cells', big / small > 1.4 && big >= 28, { small, big });
    await move(await page.run(nextMove)); const before = await state(), a = await page.run(() => { const r = document.getElementById('area').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const x0 = await cell(0); await page.drag(a.x, a.y, 70, 60); const x1 = await cell(0);
    ok('dragging moves the view and plays nothing', x1.x - x0.x > 40 && x1.y - x0.y > 30 && (await state()).opened === before.opened && (await state()).flags === before.flags, { x0, x1 });
    await page.drag(a.x, a.y, 300, 0, 4); await page.drag(a.x, a.y, 0, 300, 4); const edge = await cell(0); ok('the view stops at the corner', edge.x > a.x - 200 && edge.y > 0 && edge.x < a.x, edge);
    const pick = await page.run(() => { const g = __nbs.game, r = document.getElementById('area').getBoundingClientRect(); return g.open.findIndex((o, i) => { const c = __nbs.board.centre(i); return !o && !g.mine[i] && c.x > r.left + 12 && c.x < r.right - 12 && c.y > r.top + 12 && c.y < r.bottom - 12; }); });
    const p = await cell(pick); await page.tap(p.x, p.y); await sleep(60); ok('a tap in the zoomed view opens the cell under the finger', await page.run((i) => !!__nbs.game.open[i], pick), pick);
    for (let n = 0; n < 6; n++) { const m = await page.run(nextMove); await page.run((v) => __nbs.act(v.kind, v.i, false), m); } await sleep(500); await shot('x_zoom.png');
    await press('#zoom'); ok('zoom turns off again', await page.run(() => __nbs.zoom === undefined || document.getElementById('zoom').getAttribute('aria-pressed') === 'false'));
    // The phone's own gestures stay out of the way.
    ok('no text selection, callout or scrolling on the board', await page.run(() => { const b = getComputedStyle(document.getElementById('board')); return b.touchAction === 'none' && b.userSelect === 'none' && getComputedStyle(document.body).userSelect === 'none'; }));
  }),

  scenario('Phone 430×932 with a notch', { width: 430, height: 932, scale: 2, mobile: true }, 7, async ({ page, ok, shot, press, move, fits, track, settle }) => {
    await page.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, topMax: 59, bottom: 34, bottomMax: 34 } }); await sleep(200);
    ok('insets reach the layout', await page.run(() => parseFloat(getComputedStyle(document.getElementById('app')).paddingTop) >= 59));
    for (const k of [1, 2, 3]) {
      await track(k); await sleep(120); for (let n = 0; n < 5; n++) await move(await page.run(nextMove));
      await fits(`track ${k}`); const o = await page.run(screen, 59, 34); ok(`track ${k}: clear of the notch and home bar`, o.scroll <= 0 && !o.out.length, o);
      if (k === 1) { await sleep(500); await shot('x_mobile_430.png'); }
    }
  }),
]);

await Promise.all([
  // The phone problem: silent switch, half-awake contexts and calls that take the output away.
  scenario('Sound on a phone', { width: 390, height: 844, scale: 2, mobile: true }, 7, async ({ page, ok, press }) => {
    await page.run(() => { Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true }); const p = HTMLMediaElement.prototype, play = p.play; globalThis.__plays = []; p.play = function () { __plays.push([this.hasAttribute('playsinline'), this.src.slice(0, 14)]); return play.call(this); }; const a = __nbs.audio, chirp = a.chirp; globalThis.__chirps = 0; a.chirp = function () { __chirps++; return chirp.call(a); }; });
    ok('nothing sounds before a gesture', await page.run(() => !__nbs.audio.awake));
    await press('#mute');
    ok('the sound button wakes the sound instead of muting it', await page.until(() => __nbs.audio.awake) && await page.run(() => !__nbs.audio.muted && __chirps === 1), await page.run(() => [__nbs.audio.muted, __chirps]));
    ok('the page joins the playback session, past the silent switch', await page.run(() => navigator.audioSession.type === 'playback' && __plays.length > 0 && __plays.every(([inline, src]) => inline && src.startsWith('data:audio/wav'))), await page.run(() => __plays));
    await page.until(() => __nbs.audio.sessionOpen);
    ok('the hint is audible', await page.until(() => { const a = __nbs.audio; a.chirp(); a.analyser.getByteFrequencyData(a.freq); return a.freq.some((v) => v > 60); }));
    for (const type of ['touchstart', 'touchend', 'pointerdown', 'click', 'keydown']) {
      const back = await page.run(async (name) => { const a = __nbs.audio; await a.ctx.suspend(); await new Promise((r) => setTimeout(r, 60)); const asleep = !a.awake; document.body.dispatchEvent(name === 'keydown' ? new KeyboardEvent(name, { key: 'Shift', bubbles: true }) : new Event(name, { bubbles: true })); for (let n = 0; n < 60 && !a.awake; n++) await new Promise((r) => setTimeout(r, 25)); return { asleep, awake: a.awake }; }, type);
      ok(`${type} brings the sound back`, back.asleep && back.awake, back);
    }
    await page.run(() => { __nbs.audio.pause(); }); await sleep(120); await page.run(() => { __nbs.audio.resume(); }); await sleep(60);
    await page.tap(195, 180); ok('after a trip to the background a touch restores it', await page.until(() => __nbs.audio.awake));
    await press('#mute'); ok('once it runs, the button mutes', await page.run(() => __nbs.audio.muted)); await press('#mute'); ok('and unmutes', await page.run(() => !__nbs.audio.muted));
  }),

  ...[[844, 390], [667, 375]].map(([width, height]) => scenario(`Phone on its side ${width}×${height}`, { width, height, scale: 2, mobile: true }, 7, async ({ page, ok, shot, track, move, fits }) => {
    for (const k of [1, 3]) {
      await track(k); for (let n = 0; n < 4; n++) await move(await page.run(nextMove)); await fits(`track ${k}`);

      const o = await page.run(screen, 0, 0), s = await page.run(() => {
        const { g } = __nbs.stage;
        return { centre: g.cx, s: g.board.s, dx: g.cx - innerWidth / 2, dy: g.cy - innerHeight / 2 };
      });
      ok('track ' + k + ' fits in landscape', o.scroll <= 0 && !o.out.length, o);
      ok('track ' + k + ' stays centered', Math.abs(s.dx) < 2 && Math.abs(s.dy) < 2 && s.s >= height * .72, s);
    }
    await sleep(500); await shot(`x_landscape_${width}.png`);
  })),
  scenario('Phone 390×740 with short visual viewport', { width: 390, height: 740, scale: 2, mobile: true }, 7, async ({ page, ok, fits }) => { await roomy(page, ok, 120, 142); await fits('start'); const o = await page.run(screen, 0, 0); ok('one screen', o.scroll <= 0 && !o.out.length, o); }),

]);


await Promise.all([
  // Mouse buttons and keys can be changed; every label follows, a reload keeps them, and one button brings the defaults back.
  scenario('Key bindings', DESKTOP, 7, async ({ page, ok, state, shot, press, cell, fits, settle }) => {
    const saved = () => page.run(() => { const { mouse, keys } = JSON.parse(localStorage.getItem('neon-beat-sweeper') ?? '{}'); return { mouse, keys }; });
    const said = () => page.run(() => document.getElementById('bindMessage').textContent);
    const labels = () => page.run(() => { const text = (q) => document.querySelector(q).textContent; return { scan: text('#scan kbd'), retry: text('#retry kbd'), broken: text('#brokenRetry'), strip: [...document.querySelectorAll('#keys kbd')].map((k) => k.textContent).join(' '), rules: text('#ruleList') }; });
    const row = (action) => page.run((a) => document.querySelector(`#bindKeys [data-action="${a}"] b`).textContent, action);
    const rebind = async (action, ...key) => { await press(`#bindKeys [data-action="${action}"]`); await page.key(...key); };
    const watch = () => page.run(() => {
      const log = globalThis.__keys = { menus: [], locks: [], folds: 0 }, { audio, stage } = __nbs, lock = audio.lock, flag = stage.flag;
      addEventListener('contextmenu', (e) => log.menus.push(e.defaultPrevented));
      audio.lock = function (on) { log.locks.push(on); return lock.call(this, on); };
      stage.flag = function (t, x, y, on) { if (on) log.folds++; return flag.call(this, t, x, y, on); };
    });
    const heard = () => page.run(() => __keys);
    const click = async (i, button) => { const c = await cell(i); await page.click(c.x, c.y, button); await sleep(30); };
    const at = (i) => page.run((n) => { const { game } = __nbs; return game.flag[n] ? 'locked' : game.open[n] ? 'open' : 'closed'; }, i);
    // An open number with a star next to it and something left to open. It is completed with `lock`, then clicked with `button`.
    const chord = async (lock, button) => {
      const spot = await page.run(() => {
        const { game: g } = __nbs, near = (i) => { const x = i % g.cols, y = Math.floor(i / g.cols), out = []; for (let b = y - 1; b <= y + 1; b++) for (let a = x - 1; a <= x + 1; a++) if ((a !== x || b !== y) && a >= 0 && b >= 0 && a < g.cols && b < g.rows) out.push(b * g.cols + a); return out; };
        for (let i = 0; i < g.open.length; i++) {
          if (!g.open[i]) continue;
          const n = near(i), stars = n.filter((k) => g.mine[k] && !g.flag[k]), rest = n.filter((k) => !g.mine[k] && !g.open[k]);
          if (stars.length && rest.length) return { i, stars, rest };
        }
        return null;
      });
      if (!spot) return 'no spot';
      for (const k of spot.stars) await click(k, lock);
      await click(spot.i, button);
      return page.run((r) => __nbs.game.state !== 'lost' && r.every((k) => __nbs.game.open[k]), spot.rest);
    };
    const open = async (openWith, lockWith, name) => {
      const middle = await page.run(() => Math.floor(__nbs.game.rows / 2) * __nbs.game.cols + Math.floor(__nbs.game.cols / 2));
      const corner = 0, before = await heard();
      await click(corner, lockWith); const locked = await at(corner); await click(corner, lockWith);
      ok(`${name}: ${lockWith} never opens a tile`, (await state()).opened === 0, [locked, await state()]);
      await click(middle, openWith);
      const s = await state();
      ok(`${name}: ${openWith} opens first, safely and with the whole empty area`, s.state === 'playing' && s.opened >= 9, s);
      const star = await page.run(() => __nbs.game.mine.findIndex((m, i) => m && !__nbs.game.open[i]));
      await click(star, lockWith); ok(`${name}: ${lockWith} locks`, await at(star) === 'locked', await at(star));
      await click(star, openWith); ok(`${name}: ${openWith} leaves a locked tile alone`, await at(star) === 'locked' && (await state()).state === 'playing');
      await click(star, lockWith); ok(`${name}: ${lockWith} unlocks`, await at(star) === 'closed', await at(star));
      const after = await heard(), locks = after.locks.slice(before.locks.length);
      ok(`${name}: locking sounds and folds, unlocking sounds`, locks.at(-2) === true && locks.at(-1) === false && after.folds > before.folds, [locks, after.folds, before.folds]);

      const by = await chord(lockWith, openWith); ok(`${name}: ${openWith} on a finished number opens the rest`, by === true, by);
      const mid = await chord(lockWith, 'middle'); ok(`${name}: so does the middle button`, mid === true, mid);
      const o = (await state()).opened, closed = await page.run(() => __nbs.game.open.findIndex((v, i) => !v && !__nbs.game.flag[i]));
      await click(closed, 'middle'); ok(`${name}: the middle button leaves a closed tile alone`, (await state()).opened === o && await at(closed) === 'closed');
      const { menus } = await heard(); ok(`${name}: no context menu`, menus.length > before.menus.length && menus.every(Boolean), menus);
    };

    await watch();
    const first = await labels();
    ok('default labels', first.scan === 'F' && first.retry === 'R' && first.broken === 'RETRY (R)' && first.strip === '← ↑ ↓ → Space Enter X F R', first);
    ok('the help names the default buttons', first.rules.includes('左键') && first.rules.includes('右键'), first.rules);
    await open('left', 'right', 'default');

    // The panel, from the top bar and from the help.
    await press('#bindsOpen'); ok('the panel opens from the top bar', await page.run(() => document.getElementById('binds').open));
    const time = await page.run(() => __nbs.game.elapsed); await sleep(300); ok('the clock waits behind the panel', await page.run(() => __nbs.game.elapsed) === time && time > 0, time);
    await page.key('r', 'KeyR'); await sleep(60); ok('keys do not reach the game behind the panel', (await state()).state === 'playing');
    await press('#bindsClose'); await press('#help'); await press('#rulesBinds');
    ok('and from the help', await page.run(() => document.getElementById('binds').open && !document.getElementById('rules').open));

    await press('[data-mouse="right-open"]');
    ok('swapping the buttons is stored and announced', (await saved()).mouse === 'right-open' && /右键翻开.*左键锁定/.test(await said()), [await saved(), await said()]);
    const swapped = (await labels()).rules; ok('the help follows the buttons', swapped !== first.rules && swapped.indexOf('右键') < swapped.indexOf('左键'), swapped);

    // Recording a key.
    await press('#bindKeys [data-action="scan"]'); ok('recording asks for a key', await row('scan') === '请按键…', await row('scan'));
    await page.key('Shift', 'ShiftLeft', 16); ok('a modifier alone is refused and recording goes on', await row('scan') === '请按键…' && (await said()).includes('修饰键'), await said());
    await page.key('Tab', 'Tab', 9); ok('Tab stays with the browser', await row('scan') === '请按键…' && (await said()).includes('浏览器'), await said());
    await page.key('Escape'); ok('Esc cancels the recording only', await row('scan') === 'F' && await page.run(() => document.getElementById('binds').open), await row('scan'));
    await rebind('scan', 'q', 'KeyQ'); ok('a new key is stored', await row('scan') === 'Q' && (await saved()).keys.scan === 'q', await saved());
    await rebind('retry', 'g', 'KeyG');
    await rebind('lock', ' ', 'Space', 32);
    ok('a key in use swaps with its owner and says so', await row('lock') === 'Space' && await row('sweep') === 'X' && (await said()).includes('互换'), [await row('lock'), await row('sweep'), await said()]);
    await sleep(80); ok('recording Space does not press the button again', await page.run(() => !document.querySelector('.is-recording')));
    let now = await labels();
    ok('every label follows at once', now.scan === 'Q' && now.retry === 'G' && now.broken === 'RETRY (G)' && now.strip === '← ↑ ↓ → X Enter Space Q G' && now.rules.includes('Q'), now);
    await shot('12_key_bindings.png'); await page.key('Escape'); ok('Esc then closes the panel', await page.run(() => !document.getElementById('binds').open));

    await page.key('r', 'KeyR'); await sleep(60); ok('the old retry key is dead', (await state()).state === 'playing');
    await page.key('g', 'KeyG'); await sleep(60); await settle(); ok('the new one works', (await state()).state === 'ready');

    // A reload keeps everything; the swapped buttons then play a whole opening.
    await page.goto(page.url); await watch(); await page.run(record); await sleep(250); now = await labels();
    ok('a reload keeps the bindings', (await saved()).mouse === 'right-open' && now.scan === 'Q' && now.retry === 'G', [await saved(), now]);
    await open('right', 'left', 'swapped');
    // FEVER SCAN with its new key, from a board played with the swapped buttons.
    await page.key('g', 'KeyG'); await sleep(60); await settle();
    for (let n = 0; n < 200 && !(await state()).fever; n++) { const m = await page.run(nextMove); if (!m || m.kind === 'stuck') break; await click(m.i, m.kind === 'lock' ? 'left' : 'right'); }
    const ready = await state(); ok('swapped buttons fill FEVER', ready.fever && ready.state === 'playing', ready);
    await page.key('f', 'KeyF'); await sleep(60); ok('the old scan key is dead', (await state()).scans === ready.scans && (await state()).fever);
    await page.key('q', 'KeyQ'); await sleep(60); ok('the new scan key fires', (await state()).scans === ready.scans + 1, await state());
    // Keyboard play with the exchanged pair: X sweeps, Space locks.
    await page.key('g', 'KeyG'); await sleep(60); await settle(); await page.key('ArrowUp'); await page.key('x', 'KeyX'); await sleep(60);
    ok('X sweeps now', (await state()).opened >= 9, await state());
    const flags = (await state()).flags, spot = await page.run(() => { const { game, board } = __nbs; return board.cursor = game.open.findIndex((v) => !v); });
    await page.key(' ', 'Space', 32); await sleep(60); ok('Space locks now', (await state()).flags === flags + 1 && await at(spot) === 'locked', await state());
    const star = await page.run(() => __nbs.game.mine.findIndex((m, i) => m && !__nbs.game.flag[i])); await click(star, 'right'); await sleep(60);
    ok('the opening button can also miss', (await state()).state === 'lost', await state());

    await press('#lang'); await press('#bindsOpen');
    now = await page.run(() => ({ text: document.getElementById('binds').innerText, help: document.getElementById('ruleList').textContent, strip: document.getElementById('keys').innerText, scan: document.querySelector('#scan kbd').textContent }));
    ok('English everywhere, with the same keys', !/[\u4e00-\u9fff]/.test(now.text + now.help + now.strip) && /reset defaults/i.test(now.text) && now.scan === 'Q', now);
    await press('#bindKeys [data-action="scan"]'); ok('English prompt', await row('scan') === 'Press a key…', await row('scan')); await page.key('Escape');
    await press('#bindsReset'); now = await labels();
    ok('one button restores all defaults', (await saved()).mouse === 'left-open' && now.scan === 'F' && now.retry === 'R' && now.strip === first.strip && now.broken === first.broken, [await saved(), now]);
    await press('#bindsClose'); await press('#lang'); ok('the help is back too', (await labels()).rules === first.rules);
    await page.key('g', 'KeyG'); await sleep(60); ok('the reset key does nothing', (await state()).state === 'lost');
    await page.key('r', 'KeyR'); await sleep(60); await settle(); ok('R restarts again', (await state()).state === 'ready');
    await click(60, 'left'); ok('left opens again', (await state()).opened >= 1);

    // Every action can be changed, not just the shortcuts that have visible keycaps.
    await press('#bindsOpen');
    const keys = { up: 'w', down: 's', left: 'a', right: 'd', sweep: 'j', sweep2: 'k', lock: 'l', retry: 'b', scan: 'n' };
    for (const [name, key] of Object.entries(keys)) await rebind(name, key, 'Key' + key.toUpperCase());
    await page.goto(page.url);
    const stored = (await saved()).keys;
    ok('all nine remapped actions survive reload', Object.keys(stored).length === 9 && Object.entries(keys).every(([name,key]) => stored[name] === key), stored);
    await page.key('d','KeyD'); const i = await page.run(() => __nbs.board.cursor);
    await page.key('s','KeyS'); await page.key('a','KeyA'); await page.key('w','KeyW');
    ok('remapped navigation', await page.run(() => __nbs.board.cursor) === i-1);
    await page.key('k','KeyK'); ok('second sweep binding opens a cell', (await state()).state === 'playing');
    await page.key('b','KeyB'); await sleep(70); await settle();
    await page.key('a','KeyA'); await page.key('j','KeyJ'); ok('primary sweep binding opens a new game', (await state()).state === 'playing');

    // Damaged storage falls back instead of breaking the game.
    const damaged = [
      ['wrong types', { mouse: 7, keys: 'x' }, 'F', 'R'], ['a missing key', { mouse: 'both', keys: { scan: 'Shift', retry: 'g', lock: null } }, 'F', 'G'],
      ['two actions on one key', { keys: { scan: 'r' } }, 'F', 'R'], ['null', { mouse: null, keys: null }, 'F', 'R'],
    ];
    for (const [name, bad, scan, retry] of damaged) {
      await page.run((v) => { localStorage.setItem('neon-beat-sweeper', JSON.stringify(v)); }, bad); await page.goto(page.url); now = await labels();
      ok(`stored ${name}: falls back`, now.scan === scan && now.retry === retry && await page.run(() => document.querySelector('[data-mouse="left-open"]').getAttribute('aria-pressed') === 'true'), now);
    }
    await page.run(() => { localStorage.setItem('neon-beat-sweeper', '{broken'); }); await page.goto(page.url); ok('unreadable storage: falls back', (await labels()).scan === 'F');

    // One more button must not crowd the bar at any desktop width.
    for (const lang of ['zh', 'en']) {
      if (await page.run(() => document.documentElement.lang.slice(0, 2)) !== lang) await press('#lang');
      for (const width of [1920, 1440, 1280, 1140]) {
        await page.size(width, 800); await sleep(120);
        const bar = await page.run(() => { const r = [...document.querySelectorAll('.topbar .logo, .topbar .track, .topbar .tool, .topbar #volume')].filter((e) => e.offsetWidth).map((e) => [e.id || e.textContent.trim().slice(0, 12), e.getBoundingClientRect()]); const hits = []; r.forEach(([a, p], i) => r.slice(i + 1).forEach(([b, q]) => { if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) hits.push([a, b]); })); return { n: r.length, hits, wide: document.documentElement.scrollWidth - innerWidth, binds: document.getElementById('bindsOpen').offsetWidth }; });
        ok(`${lang} ${width}: nothing in the top bar overlaps`, bar.n >= 8 && !bar.hits.length && bar.wide <= 0 && bar.binds > 0, bar);
      }
    }
  }),
  ...[[390, 844], [375, 667], [667, 375]].map(([width, height]) => scenario(`Key bindings ${width}×${height}`, { width, height, scale: 2, mobile: true }, 7, async ({ page, ok, state, press, cell, move, fits, shot }) => {
    const bar = () => page.run(() => { const r = document.querySelector('.topbar').getBoundingClientRect(), shown = [...document.querySelectorAll('.topbar > *, .topbar .tool')].filter((e) => e.offsetWidth && !e.closest('#deck')).map((e) => e.getBoundingClientRect()); return { h: r.height, out: shown.filter((q) => q.left < 0 || q.right > innerWidth + 0.5 || q.bottom > r.bottom + 1).length }; });
    for (const lang of ['zh', 'en']) {
      if (lang === 'en') await page.run(() => document.getElementById('lang').click());
      await sleep(120); await fits(`${lang} start`);
      const b = await bar(); if (height > width) ok(`${lang}: the top bar is one row`, b.h <= 60 && !b.out, b);
      if (await page.run(() => document.getElementById('pick').offsetWidth > 0)) { await press('#pick'); await sleep(260); await fits(`${lang} menu`); }
      await press('#bindsOpen'); await sleep(120);
      const d = await page.run(() => { const q = document.getElementById('binds'), r = q.getBoundingClientRect(); return { open: q.open, in: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, side: q.scrollWidth - q.clientWidth, below: q.scrollHeight - q.clientHeight, scrolls: getComputedStyle(q).overflowY, cut: [...q.querySelectorAll('button')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent), low: Math.min(...[...q.querySelectorAll('button')].map((e) => e.offsetHeight)) }; });
      ok(`${lang}: the panel fits the screen or scrolls inside it`, d.open && d.in && d.side <= 0 && !d.cut.length && (d.below <= 0 || /auto|scroll/.test(d.scrolls)) && (height < 800 || d.below <= 0), d);
      ok(`${lang}: its buttons are big enough for a finger`, d.low >= 40, d.low); if (height === 844) await shot(`x_mobile_binds_${lang}.png`);
      if (lang === 'zh') await press('[data-mouse="right-open"]');
      await page.run(() => document.getElementById('bindsClose').click());
    }
    // Swapped mouse buttons leave the touch controls as they are.
    await move(await page.run(nextMove)); ok('a tap still sweeps', (await state()).opened >= 9, await state());
    const star = await page.run(() => __nbs.game.mine.findIndex((m, i) => m && !__nbs.game.flag[i])), c = await cell(star);
    await page.tap(c.x, c.y, 420); ok('a long press still locks', await page.run((i) => !!__nbs.game.flag[i], star));
  })),
]);


await Promise.all(tracks.map(({ id, seed }, k) =>
  scenario('Four acts ' + id, DESKTOP, seed, async ({ page, ok, state, shot, play, move, press, track, fits }) => {
    if (k) await track(k + 1);
    const first = await page.run(nextMove);
    await move(first);
    const pos = await page.run(i => __nbs.board.centre(i), first.i);
    const field = await page.run(() => __nbs.stage.field.waves[0]);
    ok('wave starts precisely at the chosen cell', Math.hypot(field.x - pos.x, field.y - pos.y) < .1 && field.amp > 0, field);
    for (const [n, progress] of [0, .26, .51, .76].entries()) {
      const act = n + 1;
      if (progress && (await state()).advance < progress) await play(s => s.advance >= progress);
      await page.until(a => __nbs.stage.world.act === a && __nbs.stage.world.s[a] > .94, act);
      const actual = await page.run(() => {
        const { world } = __nbs.stage;
        return { act: world.act, layers: __nbs.audio.active, lit: document.querySelectorAll('.layer.on').length,
          name: document.querySelector('#actName').textContent, advance: __nbs.game.advance,
          finite: world.p.every(Number.isFinite) && world.v.every(Number.isFinite), stage: __nbs.stage.g.board };
      });
      ok('act ' + act + ' and its musical layers settle together', actual.act === act && actual.layers === act + 1 && actual.lit === actual.layers && actual.finite && actual.name, actual);
      ok('the board stays still at act ' + act, Math.abs(actual.stage.x + actual.stage.s/2 - 640) < 1 && Math.abs(actual.stage.y + actual.stage.s/2 - 400) < 1, actual);
      if (act === 3) {
        await page.until(() => !__nbs.stage.world.duo);
        await page.until(() => __nbs.audio.getBeat() > __nbs.stage.world.outro);
        ok('the two-ink show can end while the bonus remains active', (await state()).fever && await page.run(() => !document.querySelector('#scan').disabled));
      }
      await shot('x_' + id + '_act' + act + '.png');
    }
    const log = await page.run(() => __log);
    ok('exactly four acts, on bar lines at least two bars apart', log.acts.length === 4 && log.acts.every((a, i) => a.act === i + 1 && a.beat % 4 === 0 &&
      a.actual >= a.beat - .01 && a.actual < a.beat + .2 && a.advance >= i / 4 &&
      (!i || a.beat - log.acts[i-1].beat >= 8)), log.acts);
    ok('music planned in advance on the same bar lines', log.plans.length === 3 && log.plans.every((p,i) =>
      p.beat === log.acts[i+1].beat && p.act === i + 2 && p.beat - p.actual >= .4), log.plans);
    ok('one cached contour per downbeat, up to four waves and four echoes', log.maxWaves === 4 && log.maxRings <= 4 && log.maxRings >= 3 &&
      log.born.length >= 7 && log.born.every((m,i) => m.beat === i * 4 && m.at - m.beat < .2 && m.cached) &&
      new Set(log.born.map(m => m.area)).size >= 2, [log.born, log.maxRings, log.maxWaves]);
    ok('opening, single/chain, fold, ribbon and FEVER were all triggered', ['first','open','flag','band','fever'].every(kind => log.moves.includes(kind)), [...new Set(log.moves)]);
    const frame = await page.run(pixels);
    ok('the final act leaves all digits clear and the ink band intact', frame.strip && frame.ns.includes(3) && !frame.bad.length, frame);
    await fits('act IV');
    await press('#scan');
    ok('the charged frame can still release a fresh FEVER', await page.until(() => __log.flips === 4) && (await state()).scans === 1);
    await play();
    await page.until(() => !document.getElementById('result').hidden && !__nbs.bow);
    ok('sleeve and all controls fit', await page.run(posterFit));
    ok('the cover reports this run, including the scan', await page.run(() => document.querySelector('#pure').hidden && document.querySelector('#cover').getAttribute('aria-label').includes(__nbs.game.track.name)));
    await shot('x_' + id + '_cover.png');
    await press('#next');
    const next = await state();
    ok('next song starts fresh and wraps back to the first', next.id === tracks[(k + 1) % 3].id && next.state === 'ready' && !next.act && !next.opened, next);
  })
));

await Promise.all([
  scenario('Interruption and foreground', DESKTOP, 7, async ({ page, ok, move, state }) => {
    await move(await page.run(nextMove));
    await page.until(() => __nbs.audio.running && __nbs.audio.getBeat() > .5);
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    const before = await page.run(() => {
      globalThis.__visibility = [];
      document.addEventListener('visibilitychange', () => __visibility.push(document.visibilityState));
      return { beat: __nbs.audio.getBeat(), elapsed: __nbs.game.elapsed };
    });
    await page.send('Page.setWebLifecycleState', { state: 'frozen' });
    await sleep(1250);
    await page.send('Page.setWebLifecycleState', { state: 'active' });
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page.until(() => !document.hidden && __nbs.audio.running);
    const back = await page.run(() => ({ beat: __nbs.audio.getBeat(), elapsed: __nbs.game.elapsed, events: __visibility }));
    ok('background and resume use browser visibility changes', back.events.includes('hidden') && back.events.at(-1) === 'visible', back);
    ok('hidden time adds neither game time nor missed beats', back.elapsed - before.elapsed < .4 && back.beat - before.beat < .9 && back.beat >= before.beat, [before, back]);
    await move(await page.run(nextMove));
    const now = await state();
    ok('next move and music both work', now.state === 'playing' && now.flags === 1 && await page.run(() => __nbs.audio.awake), now);
  }),
  scenario('Private mode without Web Audio', DESKTOP, 7, async ({ page, ok, play, move, press, state }) => {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.AudioContext = window.webkitAudioContext = undefined;
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('disabled', 'SecurityError'); } });
    ` });
    await page.goto(page.url);
    await press('#lang');
    await move(await page.run(nextMove)); await play(s => s.fever);
    const s = await state();
    ok('no device audio or storage is required for a run', s.fever && s.state === 'playing' && await page.run(() => !__nbs.audio.ctx && document.documentElement.lang === 'en'), s);
    await play();
    await page.until(() => !document.querySelector('#result').hidden && !__nbs.bow);
    ok('silent play reaches a complete record sleeve', (await state()).state === 'won' && await page.run(posterFit));
    await press('#again'); ok('retry is still available', (await state()).state === 'ready');
  }),
]);
if (!skipPerf) await benchmark(scenario, DESKTOP);
await chrome.close(); server.close();
if (!passed && !failures.length) failures.push('No matching scenarios');
console.log(`${root}\n${passed} checks passed, ${failures.length} failed`);
for (const f of failures) console.log('  ✗ ' + f);
process.exit(failures.length ? 1 : 0);
