import { nextMove, sleep } from './browser.mjs';

// Legal, deterministic play to a zero-cell chain in act IV. The first tap is
// always a real browser gesture. No time, mine, act or FEVER state is injected.
export const tracks = [
  { id: 'candy', seed: 7, steps: 31, chain: 7, next: 7 },
  { id: 'cyber', seed: 2, steps: 45, chain: 15, next: 58 },
  { id: 'starlight', seed: 7, steps: 106, chain: 8, next: 197 },
];

function sample(stress, move, frames) {
  return new Promise(resolve => {
    const { stage, game, act, scan, audio } = __nbs;
    const flag = game.flag.indexOf(1), opened = game.opened;
    const gaps = [], costs = [];
    let last, flips = 0, waves = 0, fever = 0, loud = 0;
    function frame(t) {
      if (last !== undefined) {
        gaps.push(t - last); costs.push(stage.cost);
        flips += Number(stage.world.flip); waves = Math.max(waves, stage.field.waves.length);
        fever += Number(stage.world.duo); loud += Number(!__nbs.breath.resting);
      }
      last = t;
      // Keep playing at 2 taps/s through the normal scene, then spend SCAN,
      // trigger the chain and carry on playing through the two-ink scene.
      if (gaps.length < frames && gaps.length % 30 === 0) act('lock', flag, false);
      if (stress && gaps.length === 8) { scan(); act(move.kind, move.i, false); }
      if (gaps.length < frames) requestAnimationFrame(frame);
      else resolve({ gaps, costs, flips, waves, fever, loud, quality: stage.quality,
        scale: stage.k, opened: game.opened - opened, state: game.state,
        layers: audio.active, running: audio.running, act: stage.world.act });
    }
    requestAnimationFrame(frame);
  });
}

export const stats = (a) => {
  const sorted = a.slice().sort((a, b) => a - b), at = p => sorted[Math.ceil(p * a.length) - 1];
  return { mean: a.reduce((x, y) => x + y) / a.length, p50: at(.5), p95: at(.95), p99: at(.99), max: at(1), late: a.filter(x => x > 20).length };
};
const round = (k, v) => typeof v === 'number' ? +v.toFixed(3) : v;

export async function benchmark(scenario, desktop) {
  const mobile = { width: 390, height: 844, scale: 3, mobile: true, throttle: 4 };
  for (const device of [desktop, mobile]) for (const [i, t] of tracks.entries()) {
    const name = 'Frame rate ' + t.id + (device.mobile ? ' phone 4x' : ' desktop');
    await scenario(name, device, t.seed, async ({ page, ok, track, move, state }) => {
      if (i) await track(i + 1);
      await move(await page.run(nextMove));
      for (let n = 1; n < t.steps; n++) {
        const m = await page.run(nextMove);
        if (!m || m.kind === 'stuck') throw new Error('blocked at move ' + n);
        await page.run(m => __nbs.act(m.kind, m.i, false), m);
        await sleep(18);
      }
      const m = await page.run(nextMove), s = await state();
      if (m?.kind !== 'sweep' || m.i !== t.next || s.advance < .75 || !s.fever)
        throw new Error('invalid benchmark starting point ' + JSON.stringify({ m, s }));
      await page.until(() => __nbs.stage.world.act === 4 && __nbs.stage.world.s[4] > .94 && !__nbs.stage.world.duo);
      await sleep(1000);
      for (const stress of [false, true]) {
        const label = stress ? 'FEVER + chain' : 'Act IV';
        const { gaps, costs, ...run } = await page.run(sample, stress, m, 240);
        const r = stats(gaps), c = stats(costs), fps = 1000 / r.mean;
        const report = { name, label, frames: gaps.length, fps, ms: r, stageMs: c, ...run };
        console.log('  perf ' + JSON.stringify(report, round));
        ok(label + ' runs at 60 Hz', fps >= 59 && r.p95 < 18 && r.late <= gaps.length * .02, r);
        ok(label + ' stage p95 budget', c.p95 <= (device.mobile ? 4 : 6), c);
        ok(label + ' plays with music, ripples and all five tracks', run.running && run.layers === 5 && run.act === 4 &&
          run.state === 'playing' && run.waves >= 2 && run.loud > 190, run);
        ok(label + ' covers the intended effects', stress ? run.opened >= t.chain && run.flips === 2 && run.fever >= 220 :
          run.opened === 0 && !run.flips && !run.fever, run);
      }
    });
  }
}
