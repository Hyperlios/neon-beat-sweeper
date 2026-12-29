// The square sleeve is drawn once at print resolution. Game coordinates, never a
// screenshot, define the grooves, constellation and catalogue number.
import { INK, TAU, hash } from './gfx.js';
import { star } from './board.js';

const PAPER = '#FFFAF1', PINK = '#FF2A9D', CYAN = '#00F0FF', GOLD = '#FFEE00';
const PALETTES = { candy: [PINK, GOLD, CYAN], cyber: [CYAN, PINK, GOLD], starlight: ['#FFD13B', PINK, CYAN] };
const TYPE = '"NBS Kanit", "NBS Display CN", sans-serif';

export function printCover(canvas, game, trail, cuts, time, copy) {
  const { track, result: r, cols } = game;
  const [primary, secondary, accent] = PALETTES[track.id];
  const ctx = canvas.getContext('2d');
  const fill = (color, path) => {
    ctx.fillStyle = color;
    if (path) ctx.fill(path); else ctx.fill();
  };
  const stroke = (w, color, path) => {
    ctx.lineWidth = w; ctx.strokeStyle = color;
    if (path) ctx.stroke(path); else ctx.stroke();
  };
  const rect = (x, y, w, h, ink) => { ctx.fillStyle = ink; ctx.fillRect(x, y, w, h); };
  const disc = (x, y, radius, color) => { ctx.beginPath(); ctx.arc(x, y, radius, 0, TAU); fill(color); };
  const text = (label, x, y, size, ink, width, bold = true, align = 'left') => {
    ctx.font = (bold ? 'italic 900 ' : '600 ') + size + 'px ' + TYPE;
    ctx.fillStyle = ink; ctx.textAlign = align;
    ctx.fillText(label, x, y, width);
  };
  let edition = game.seed;
  for (const m of trail) edition = (edition * 31 + m.i * 2 + (m.kind === 'lock')) >>> 0;
  const serial = edition.toString(16).padStart(8, '0').toUpperCase();
  canvas.dataset.edition = serial;
  ctx.setTransform(canvas.width / 1000, 0, 0, canvas.height / 1000, 0, 0);
  ctx.lineJoin = 'round';
  rect(0, 0, 1000, 1000, primary);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, 1000, 807); ctx.clip();

  // Oversized misregistered echoes run right off the paper.
  const centre = 487, line = 493;
  for (let i = 0; i < 21; i++) {
    const a = TAU * (i / 21 + hash(edition) * .05);
    ctx.beginPath(); ctx.moveTo(centre, line); ctx.arc(centre, line, 940, a, a + .145); ctx.closePath();
    fill(i % 3 === 0 ? secondary : i % 3 === 1 ? '#6E36DB' : accent);
  }
  for (let y = 4; y < 810; y += 16) for (let x = y % 32 + 5; x < 1000; x += 16) {
    const d = Math.abs(x - 500) + Math.abs(y - 480) * .45;
    if (d > 350) disc(x, y, Math.min(6, (d - 350) / 40), INK);
  }
  for (let j = 0; j < cuts.length; j++) {
    const shape = cuts[j], k = (1150 - j * 127) / Math.max(shape.w, shape.h);
    ctx.save(); ctx.translate(centre, line); ctx.rotate(-.21 + .083 * j); ctx.scale(k, k);
    stroke(38 / k, INK, shape.path); stroke(20 / k, [primary, PAPER, secondary, accent][j % 4], shape.path);
    ctx.restore();
  }
  disc(centre + 13, line + 11, 327, INK);
  disc(centre, line, 327, PAPER);
  disc(centre, line, 319, INK);
  for (let k = 0; k < 10; k++) {
    ctx.beginPath(); ctx.arc(centre, line, 309 - k * 6.7, 0, TAU);
    stroke(k % 3 ? 2 : 3, k === 3 ? primary : '#463365');
  }
  for (let i = 0; i < 2; i++) for (const [start, end] of [[.02, .26], [.31, .36]]) {
    const a = i * Math.PI - .85;
    ctx.beginPath(); ctx.arc(centre, line, 306, a + start, a + end);
    ctx.arc(centre, line, 252, a + end, a + start, true); ctx.closePath(); fill('#7053AF');
  }

  // A constellation on a square grid printed over the centre label.
  const span = 395, cell = span / cols, startX = centre - span / 2, startY = line - span / 2;
  const pos = i => [startX + (i % cols + .5) * cell, startY + (Math.floor(i / cols) + .5) * cell];
  rect(startX - 12, startY - 12, span + 24, span + 24, INK);
  rect(startX - 5, startY - 5, span + 10, span + 10, primary);
  rect(startX, startY, span, span, '#1E1043');
  for (let i = 0; i < game.size; i++) disc(...pos(i), 2.7, '#7F67A2');
  const moves = trail.filter(m => m.kind === 'open');
  ctx.beginPath();
  for (const m of moves) ctx.lineTo(...pos(m.i));
  stroke(3, '#8965CD');
  for (const m of moves) disc(...pos(m.i), Math.min(cell * .22, 4 + Math.sqrt(m.n)), accent);
  const locks = [...new Set(trail.filter(m => m.kind === 'lock' && game.flag[m.i]).map(m => m.i))];
  ctx.beginPath(); locks.forEach(i => ctx.lineTo(...pos(i))); stroke(3.6, secondary);
  for (let i = 0; i < game.size; i++) if (game.flag[i]) {
    star(ctx, ...pos(i), cell * .49, .46, 5);
    stroke(6, INK); fill(locks.includes(i) ? GOLD : PAPER);
  }
  if (moves.length) {
    const [x, y] = pos(moves.at(-1).i);
    disc(x, y, cell * .4, PAPER); disc(x, y, cell * .25, primary); disc(x, y, cell * .1, INK);
  }

  ctx.save(); ctx.translate(33, 214); ctx.rotate(-.055);
  const nameSize = track.id === 'starlight' ? 88 : 148;
  ctx.font = 'italic 900 ' + nameSize + 'px ' + TYPE; ctx.textAlign = 'left';
  ctx.lineWidth = 24; ctx.strokeStyle = INK; ctx.strokeText(track.name, 4, 10, 914);
  ctx.lineWidth = 14; ctx.strokeText(track.name, 0, 0, 914);
  text(track.name, 0, 0, nameSize, PAPER, 914); ctx.restore();

  ctx.save(); ctx.translate(844, 334); ctx.rotate(.13);
  star(ctx, 0, 10, 144, .77, 14); fill(INK);
  star(ctx, 0, 0, 144, .77, 14); stroke(11, INK); fill(GOLD);
  text(copy.rank, 0, -42, 25, INK, 110, false, 'center');
  text(r.rank, -4, 52, 118, INK, 162, true, 'center'); ctx.restore();
  ctx.save(); ctx.translate(28, 743); ctx.rotate(-.13);
  rect(0, -61, 256, 89, INK); rect(3, -68, 247, 84, PAPER); rect(10, -61, 233, 70, INK);
  text(r.pure ? 'PURE' : 'CLEAR', 27, -6, 59, accent, 172);
  for (let n = 0; n < 2; n++) {
    const dx = 190 + n * 18;
    ctx.beginPath(); ctx.moveTo(dx, -43); ctx.lineTo(dx + 13, -26); ctx.lineTo(dx, -9); stroke(8, PAPER);
  }
  ctx.restore(); ctx.restore();

  rect(0, 0, 1000, 60, INK);
  text('NEON BEAT SWEEPER', 34, 41, 33, PAPER, 370);
  text('SIDE ' + track.no + '   /   ' + track.bpm + ' BPM', 500, 40, 24, primary, 260, false, 'center');
  text('LIMITED PRESS   •   ' + serial, 966, 40, 23, PAPER, 313, false, 'right');

  rect(0, 802, 1000, 198, INK);
  const colsAt = [35, 383, 613];
  for (const [i, [key, value, width]] of [[copy.total, r.score.toLocaleString('en-US'), 300], [copy.time, time, 193], [copy.maxCombo, '×' + r.combo, 152]].entries()) {
    text(key, colsAt[i], 849, 26, primary, width, false);
    text(value, colsAt[i], 917, 73, PAPER, width);
  }
  rect(35, 939, 718, 2, '#735792');
  text('ON BEAT  ×' + game.beats + '      /      FEVER  ×' + game.fevers + '      /      SCAN  ×' + game.scans, 35, 977, 24, PAPER, 482, false);
  text(game.newBest ? copy.newBest : copy.best + ' ' + game.best.toLocaleString('en-US'), 749, 977, 26, GOLD, 210, true, 'right');
  rect(792, 829, 176, 144, PAPER);
  for (let x = 804, i = 0; x < 954; i++) {
    const w = 2 + Math.floor(hash(edition + i) * 6);
    rect(x, 842, w, 83, INK); x += w + (i % 3 ? 3 : 6);
  }
  text('NBS ' + track.no + ' ' + serial, 880, 959, 21, INK, 152, false, 'center');
}
