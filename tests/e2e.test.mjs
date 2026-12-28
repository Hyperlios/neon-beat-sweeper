// Plays the game in a real Chrome with real mouse, touch and key events.
//   node tests/e2e.test.mjs [folder with index.html] [--shots folder]
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { serve, launch, nextMove, sleep } from './browser.mjs';

const args = process.argv.slice(2), at = args.indexOf('--shots');
const shots = at < 0 ? null : resolve(args.splice(at, 2)[1]);
const root = resolve(args[0] || new URL('..', import.meta.url).pathname.split('/').map(decodeURIComponent).join('/'));
if (shots) await mkdir(shots, { recursive: true });

let passed = 0; const failures = [];
const server = await serve(root), chrome = await launch();
const DESKTOP = { width: 1280, height: 800, scale: 2 };
const state = () => { const { game } = __nbs; return { state: game.state, opened: game.open.reduce((a, b) => a + b, 0), flags: game.flag.reduce((a, b) => a + b, 0), score: game.score, combo: game.combo, meter: game.meter, fever: game.fever, scans: game.scans, mines: game.track.mines, id: game.track.id }; };
const overflow = () => ({ inner: innerWidth, scroll: document.documentElement.scrollWidth, out: [...document.querySelectorAll('#app *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.id || e.className).slice(0, 5) });

async function scenario(name, options, seed, body) {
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
    press: async (selector) => { const p = await page.run((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, selector); if (options.mobile) await page.tap(p.x, p.y); else await page.click(p.x, p.y); await sleep(60); },
    /** Logic-only play until `stop` is true or the game ends. */
    play: async (stop = () => false, gap = 15) => { for (let n = 0; n < 400; n++) { const m = await page.run(nextMove); if (!m) return n; if (m.kind === 'stuck') throw new Error('board needs a guess'); await move(m); await sleep(gap); if (stop(await page.run(state))) return n; } throw new Error('too many moves'); },
    fits: async (label) => { const o = await page.run(overflow); ok(`${label}: no sideways overflow`, o.inner === options.width && o.scroll <= o.inner && !o.out.length, o); },
  };
  try { await page.goto(`${server.url}?qa&seed=${seed}`); await sleep(250); await body(kit); } catch (e) { failures.push(`${name}: ${e.message}`); }
  ok('no errors, warnings or failed requests', !page.problems.length, page.problems.slice(0, 5));
  ok('no external requests', !page.external.length, page.external.slice(0, 5));
  await page.close().catch(() => {});
}

await Promise.all([
  scenario('Candy Pop full clear', DESKTOP, 7, async ({ page, ok, state, shot, play, move, press, fits }) => {
    await fits('start');
    ok('starts in Chinese', await page.run(() => document.documentElement.lang === 'zh-CN'));
    await sleep(500); await shot('01_candy_pop_start.png');
    await move(await page.run(nextMove));
    let s = await state();
    ok('first sweep opens at least 3×3', s.state === 'playing' && s.opened >= 9, s);
    ok('audio clock runs', await page.until(() => __nbs.audio.running));
    const beat = await page.run(() => __nbs.audio.getBeat()); await sleep(500);
    const moved = await page.run(() => __nbs.audio.getBeat()) - beat;
    ok('beat clock follows 124 BPM', moved > 0.7 && moved < 2.2, moved);
    ok('spectrum reacts to the music', await page.until(() => Math.max(...__nbs.audio.getSpectrum()) > 0.05));
    await play();
    s = await state();
    ok('board cleared by logic alone', s.state === 'won' && s.scans === 0, s);
    await page.until(() => !document.getElementById('result').hidden); await sleep(1100);
    const card = await page.run(() => ({ rank: document.getElementById('rank').textContent, pure: !document.getElementById('pure').hidden, total: document.getElementById('total').textContent, best: JSON.parse(localStorage.getItem('neon-beat-sweeper')).best.candy.score, score: __nbs.game.score }));
    ok('S or S+ with PURE badge', /^S\+?$/.test(card.rank) && card.pure, card);
    ok('best score is stored', card.best === card.score && card.score > 0, card);
    await fits('result'); await shot('05_stage_clear_rank_s.png');
    await page.run(() => document.getElementById('lang').click());
    ok('result switches to English', await page.run(() => document.documentElement.lang === 'en' && !/[\u4e00-\u9fff]/.test(document.getElementById('result').innerText)));
    await sleep(100); await shot('x_result_en.png');
    await page.key('r', 'KeyR');
    ok('R restarts', (await state()).state === 'ready' && await page.run(() => document.getElementById('result').hidden));
  }),

  scenario('Cyber Pulse scan and miss', DESKTOP, 11, async ({ page, ok, state, shot, play, press, cell, fits }) => {
    await press('.track:nth-child(2)');
    ok('track switch', (await state()).id === 'cyber');
    await play((s) => s.meter >= 60); await sleep(250); await fits('midgame'); await shot('02_cyber_pulse_midgame.png');
    await play((s) => s.fever);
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
    await fits('miss'); await shot('04_miss_beat_broken.png');
    await press('#brokenRetry');
    ok('retry button restarts', (await state()).state === 'ready' && await page.run(() => document.getElementById('broken').hidden));
  }),

  scenario('Starlight fever', DESKTOP, 5, async ({ page, ok, state, shot, play, press, cell, fits }) => {
    await press('.track:nth-child(3)');
    await play((s) => s.fever && s.opened > 90, 20);
    for (let i = 0; i < 40 && await page.run(() => __nbs.stage.calls.length > 0); i++) await sleep(25);
    await shot('03_fever_mode_overdrive.png'); await fits('fever');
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
    await page.key('r', 'KeyR'); await page.key('ArrowDown'); await page.key('Enter');
    ok('keyboard play works', (await state()).state === 'playing');
  }),

  scenario('Phone 390×844', { width: 390, height: 844, scale: 2, mobile: true }, 7, async ({ page, ok, state, shot, play, press, cell, move, fits }) => {
    await fits('start');
    for (let n = 0; n < 7; n++) await move(await page.run(nextMove));
    const s = await state(); ok('tap sweeps and long press locks', s.state === 'playing' && s.opened >= 9 && s.flags >= 1, s);
    await sleep(400); await fits('midgame'); await shot('06_mobile_390.png');
    await press('[data-mode="lock"]');
    const target = await page.run(() => { const g = __nbs.game; return g.mine.findIndex((m, i) => m && !g.flag[i]); }), c = await cell(target);
    await page.tap(c.x, c.y); ok('LOCK mode locks on tap', await page.run((i) => !!__nbs.game.flag[i], target));
    await press('[data-mode="sweep"]');
    await play(); await page.until(() => !document.getElementById('result').hidden); await sleep(1000); await fits('result'); await shot('x_mobile_result.png');
    await press('#again'); await press('.track:nth-child(3)'); await sleep(150); await fits('15×15');
    const cellSize = await page.run(() => __nbs.board.cell / __nbs.board.dpr); ok('15×15 cells stay tappable', cellSize >= 23, cellSize);
    await move(await page.run(nextMove)); await move({ kind: 'sweep', i: await page.run(() => __nbs.game.mine.indexOf(1) < 0 ? __nbs.game.mine.findIndex(Boolean) : __nbs.game.mine.indexOf(1)) });
    await sleep(700); ok('miss on phone', (await state()).state === 'lost'); await fits('miss'); await shot('x_mobile_miss.png');
  }),
]);
await chrome.close(); server.close();
console.log(`${root}\n${passed} checks passed, ${failures.length} failed`);
for (const f of failures) console.log('  ✗ ' + f);
process.exit(failures.length ? 1 : 0);
