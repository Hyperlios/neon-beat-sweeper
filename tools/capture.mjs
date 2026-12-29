// node tools/capture.mjs <out> [folder-or-url] [--variants] [--only=candy|cyber|starlight|mobile]
// This player has no QA bridge, chosen seed or access to hidden game state.
// It reads ink and coloured digit pixels, then submits ordinary clicks / taps.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRACKS, deduce, neighbours } from '../src/engine.js';
import { ACT_AT } from '../src/acts.js';
import { NUMBER_COLORS } from '../src/board.js';
import { STRINGS } from '../src/i18n.js';
import { launch, sleep, serve } from '../tests/browser.mjs';

const args = process.argv.slice(2);
const [out, source = fileURLToPath(new URL('..', import.meta.url))] = args.filter(a => !a.startsWith('--'));
if (!out) throw new Error('Choose an output folder');
const variants = args.includes('--variants'), only = args.find(a => a.startsWith('--only='))?.split('=')[1];
const names = ['01_track1_act1_start', '02_track1_act3_echo_cut', '03_track1_fever_duotone',
  '04_track2_cyber_mid', '05_track3_starlight_act4', '06_victory_poster', '07_mobile_390_live'];
const palette = NUMBER_COLORS.map(c => parseInt(c.slice(1), 16) || 0);
const root = resolve(out);
await mkdir(root, { recursive: true });
const server = /^https?:/.test(source) ? null : await serve(resolve(source));
const url = server?.url ?? source;
assert.equal(new URL(url).search, '', 'Use the ordinary entry URL');
const chrome = await launch();

// Each opened key is #0D0726. All other colours, including flag stickers,
// remain unknown. Reject a partly animated cell instead of guessing its value.
function readKeys(cols, palette) {
  const canvas = document.querySelector('#board'), { width, height } = canvas;
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const pad = Math.round(7 * Math.min(3, devicePixelRatio)), s = (width - 2 * pad) / cols;
  const keys = [], uncertain = [];
  for (let i = 0; i < cols * cols; i++) {
    const x = pad + s * (i % cols), y = pad + s * Math.floor(i / cols);
    let ink = 0, area = 0, n = 0;
    for (let h = Math.ceil(.2 * s); h < .8 * s; h += 2) for (let w = Math.ceil(.2 * s); w < .8 * s; w += 2) {
      const p = 4 * ((y+h)*width + x+w), rgb = (pixels[p] << 16) + (pixels[p+1] << 8) + pixels[p+2];
      if (rgb === 0x0d0726) ink++;
      else if (!n) n = Math.max(0, palette.indexOf(rgb));
      area++;
    }
    if (ink > area * .4) {
      if (!n && ink < area * .98) uncertain.push(i);
      keys.push(n);
    } else keys.push(-1);
  }
  return { keys, uncertain };
}

// Sample painted pixels outside the 12 px border, including anti-aliased edges.
function screenInks(primary) {
  const c = document.querySelector('#back'), { width, height } = c;
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(c, 0, 0);
  const p = ctx.getImageData(0, 0, width, height).data;
  const b = document.querySelector('#board').getBoundingClientRect();
  let dark = 0, paper = 0, n = 0;
  for (let y = 0; y < height; y += 5) for (let x = 0; x < width; x += 5) {
    const xx = x*innerWidth/width, yy = y*innerHeight/height;
    if (xx >= b.left-12 && xx <= b.right+12 && yy >= b.top-12 && yy <= b.bottom+12) continue;
    const j = 4 * (y * width + x), rgb = (p[j] << 16) + (p[j+1] << 8) + p[j+2];
    n++; dark += Number(rgb === 0x0b0420); paper += Number(rgb === primary);
  }
  return { dark: dark/n, paper: paper/n, total: (dark+paper)/n };
}

async function session(track, mobile) {
  const width = mobile ? 390 : 1280, height = mobile ? 844 : 800, scale = mobile ? 3 : 2;
  const page = await chrome.page({ width, height, scale, mobile });
  const label = mobile ? 'mobile' : track.id;
  const { cols, mines } = track, near = neighbours(cols, cols), size = cols * cols, flags = new Set();
  const primary = parseInt(track.colors[0].slice(1), 16);
  let grid, first = 0, opened = 0, progress = 0, moves = 0, shown = [];
  const player = (x,y,lock = false) => mobile ? page.tap(x, y, lock ? 350 : 0) : page.click(x, y, lock ? 'right' : 'left');
  const press = async selector => {
    const pt = await page.run(q => {
      const e = document.querySelector(q), r = e.getBoundingClientRect();
      if (!r.height || !r.width || e.disabled) throw new Error('Unavailable control ' + q);
      return [r.left+r.width/2, r.top+r.height/2];
    }, selector);
    await player(...pt); await sleep(390);
  };
  const move = async (i, lock = false) => {
    assert.ok(i >= 0 && i < size && !flags.has(i));
    await player(grid.x + (i % cols + .5) * grid.s, grid.y + (Math.floor(i/cols) + .5) * grid.s, lock);
    if (lock) flags.add(i);
    await sleep(mobile ? 78 : 62); moves++;
  };
  async function read() {
    await sleep(420);
    const p = await page.run(readKeys, cols, palette);
    assert.deepEqual(p.uncertain, [], 'ambiguous digit after animation');
    shown = p.keys;
    opened = shown.filter(n => n >= 0).length;
    if (!first) first = opened;
    progress = (opened-first)/(size-mines-first);
    const ui = await page.run(() => ({
      failed: !document.querySelector('#broken').hidden,
      ending: document.querySelector('#app').classList.contains('ending'),
      remaining: Number(document.querySelector('#mines').textContent),
    }));
    assert.ok(!ui.failed, 'a visible deduction hit a mine');
    assert.equal(ui.ending, progress === 1);
    if (!ui.ending) assert.equal(ui.remaining, mines - flags.size, 'missed lock');
  }
  const decide = () => {
    const d = deduce(cols, cols, mines, shown);
    // Single-cell deductions first, to avoid jumping past the requested act.
    const knownMines = new Set(d.mines);
    const weight = i => 12 * Number(near[i].some(j => knownMines.has(j))) + near[i].filter(j => shown[j] >= 0).length;
    return { flags: d.mines.filter(i => !flags.has(i)), safe: d.safe.sort((a,b) => weight(b) - weight(a)) };
  };
  async function save(id, variant = '') {
    const ui = await page.run(() => {
      const board = document.querySelector('#board').getBoundingClientRect();
      const rect = q => document.querySelector(q).getBoundingClientRect();
      const top = rect('.topbar').bottom, floor = rect('#modes').top;
      return {
        act: document.querySelector('#actNo').textContent,
        layers: document.querySelectorAll('#layers .on').length,
        score: document.querySelector('#score').textContent,
        time: document.querySelector('#time').textContent,
        meter: document.querySelector('#fever').getAttribute('aria-valuenow'),
        dx: board.x + board.width/2 - innerWidth/2, dy: board.y + board.height/2 - innerHeight/2,
        above: board.top - top, below: floor - board.bottom,
        full: document.documentElement.scrollWidth === innerWidth && document.documentElement.scrollHeight === innerHeight,
        ending: !document.querySelector('#result').hidden, edition: document.querySelector('#cover').dataset.edition,
      };
    });
    assert.equal(ui.ending, id === 6); assert.ok(ui.full && Math.abs(ui.dx) < 1);
    if (mobile) assert.ok(Math.abs(ui.above - ui.below) <= 2);
    else assert.ok(Math.abs(ui.dy) < 1);
    const inks = await page.run(screenInks, primary);
    if (id === 3) assert.ok(inks.total > .9 && inks.paper > .15 && inks.dark > .15);
    if ([2,4,5,7].includes(id)) assert.ok(inks.total < .88, 'colour act expected');
    if ([1,2,4,5,7].includes(id)) {
      const act = id === 1 ? 1 : id === 5 || (id === 7 && progress >= ACT_AT[2]) ? 4 : 3;
      assert.equal(ui.act, STRINGS.zh.actNo[act-1]);
      assert.equal(ui.layers, act+1);
    }
    const png = await page.shot();
    assert.equal(png.readUInt32BE(16), width * scale); assert.equal(png.readUInt32BE(20), height * scale);
    const file = names[id-1] + variant + '.png';
    await writeFile(join(root, file), png);
    console.log(JSON.stringify({ file, url, moves, first, opened, flags: flags.size, progress, inks, ...ui }));
  }
  const waitForCover = () => page.until(() => {
    const result = document.querySelector('#result');
    return !result.hidden && result.style.opacity === '1';
  });
  async function photo(id) {
    await save(id);
    if (variants) for (const v of ['-b','-c']) { await sleep(520); await save(id,v); }
  }
  try {
    await page.send('Network.setCacheDisabled', { cacheDisabled: true });
    await page.goto(url);
    await page.until(() => document.fonts.status === 'loaded');
    assert.ok(await page.run(() => !('__nbs' in window) && !location.search));
    if (!await page.run(() => document.documentElement.lang === 'zh-CN')) await press('#lang');
    if (track !== TRACKS[0]) await press('.track[data-track="' + track.id + '"]');
    grid = await page.run(cols => {
      const r = document.querySelector('#board').getBoundingClientRect();
      return { x: r.left + 7, y: r.top + 7, s: (r.width - 14)/cols };
    }, cols);
    const candy = track === TRACKS[0] && !mobile;
    // Stop at the actual act boundary. The phone shot needs a live board,
    // so a chain reaching the fourth act is also a valid portrait scene.
    const target = track === TRACKS[2] ? ACT_AT[2] : ACT_AT[1];
    const limit = mobile || track === TRACKS[2] ? 1 : ACT_AT[2];
    let feverTaken = false;
    for (let attempt = 1; attempt <= 7; attempt++) {
      if (attempt > 1) {
        // A flood can finish the board before the desired act. During the
        // four-bar finale the in-game Retry button no longer takes input.
        if (progress === 1) {
          await waitForCover();
          await press('#again');
        } else await press('#retry');
        await page.until(() => document.querySelector('#result').hidden &&
          !document.querySelector('#app').classList.contains('ending') &&
          !document.querySelectorAll('#layers .on').length);
        flags.clear(); first = opened = moves = progress = 0; feverTaken = false;
      }
      await move(Math.floor(cols/2) * (cols+1)); await read();
      assert.ok(first >= 9 && first < (size-mines) * .25);
      if (candy) { await sleep(820); await photo(1); }
      const maximum = mobile ? 4 : [5,10,21][TRACKS.indexOf(track)];
      while (progress < target && moves < size * 2) {
        const d = decide();
        assert.ok(d.safe.length, 'no safe move visible in ' + label);
        if (d.flags.length && flags.size < maximum) {
          for (const i of d.flags.slice(0, Math.min(2, maximum-flags.size))) await move(i, true);
        }
        const batch = Math.max(1, Math.min(track === TRACKS[2] ? 6 : 3, Math.floor((target-progress)*(size-mines-first))));
        for (const i of d.safe.slice(0, batch)) await move(i);
        await read();
        if (candy && !feverTaken && progress > .13 && progress < ACT_AT[2] && await page.run(() => !document.querySelector('#scan').disabled)) {
          await sleep(250); await photo(3); feverTaken = true;
        }
      }
      if (progress < limit && progress >= target && (!candy || feverTaken)) break;
      console.log(label + ' skipped photo range, replaying via ' + (progress === 1 ? 'the cover' : 'retry'));
      if (attempt === 7) throw new Error('Could not obtain the right act');
    }
    const act = progress < ACT_AT[2] ? 3 : 4;
    await page.until(a => document.querySelector('#actNo').textContent === a, STRINGS.zh.actNo[act-1]);
    // Wait for the damped motion to settle and the two-ink performance to end.
    await sleep(2850);
    const end = Date.now() + 30000;
    while ((await page.run(screenInks, primary)).total > .88) {
      if (Date.now() > end) throw new Error('FEVER did not end');
      await sleep(330);
    }
    await sleep(1080);
    const lock = decide().flags.at(-1);
    if (lock !== undefined) await move(lock, true);
    if (!mobile) await page.move(4, height/2);
    await sleep(650);
    await photo(mobile ? 7 : candy ? 2 : act === 3 ? 4 : 5);
    if (candy) {
      while (progress < 1 && moves < size * 2) {
        const d = decide();
        assert.ok(d.safe.length);
        for (const i of d.flags) await move(i, true);
        for (const i of d.safe.slice(0,4)) await move(i);
        await read();
      }
      assert.equal(progress, 1);
      await waitForCover();
      await sleep(500); await save(6);
    }
    assert.deepEqual(page.problems, []);
    const urls = [...new Set(page.requests.filter(u => /^https?:/.test(u)))];
    assert.ok(urls.every(u => u.startsWith(url)), 'outside request');
    assert.ok(urls.some(u => u.endsWith('/src/main.js')) && urls.some(u => u.endsWith('/fonts/nbs-kanit-900i.woff2')));
    console.log(label + ' ordinary entry · ' + urls.length + ' same-origin responses · 0 problems');
  } finally { await page.close(); }
}
try {
  if (only) assert.ok(['mobile', ...TRACKS.map(t => t.id)].includes(only));
  for (const t of TRACKS) if (!only || only === t.id) await session(t, false);
  if (!only || only === 'mobile') await session(TRACKS[0], true);
} finally { await chrome.close(); server?.close(); }
