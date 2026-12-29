// The true outline of what the player has opened, for ECHO CUT. It reads opened cells only, so it can never give a mine away.
const CUT = 0.24; // corner chamfer, in cells

/** Closed loops round the opened cells, as corner points in cell units. Outer edges run clockwise, holes the other way. */
export function outline(cols, rows, open) {
  const at = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows && open[y * cols + x];
  const from = new Map(), key = (x, y) => y * (cols + 1) + x;
  const edge = (x, y, dx, dy) => { const k = key(x, y); (from.get(k) ?? from.set(k, []).get(k)).push({ x, y, dx, dy }); };
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (!at(x, y)) continue;
    if (!at(x, y - 1)) edge(x, y, 1, 0);
    if (!at(x + 1, y)) edge(x + 1, y, 0, 1);
    if (!at(x, y + 1)) edge(x + 1, y + 1, -1, 0);
    if (!at(x - 1, y)) edge(x, y + 1, 0, -1);
  }
  const loops = [];
  for (const list of from.values()) while (list.length) {
    const first = list.pop(), points = [];
    let e = first, area = 0;
    do {
      const nx = e.x + e.dx, ny = e.y + e.dy, next = from.get(key(nx, ny)) ?? [];
      area += e.x * ny - nx * e.y;
      // Where two cells touch at a corner, turn right: each patch keeps its own loop.
      let k = next.findIndex((n) => n.dx === -e.dy && n.dy === e.dx);
      if (k < 0) k = 0;
      const n = nx === first.x && ny === first.y && !(next.length && next[k].dx === -e.dy && next[k].dy === e.dx) ? first : next.splice(k, 1)[0] ?? first;
      if (n.dx !== e.dx || n.dy !== e.dy) points.push({ x: nx, y: ny, ax: e.dx, ay: e.dy, bx: n.dx, by: n.dy });
      e = n;
    } while (e !== first);
    loops.push({ points, area: area / 2 });
  }
  return loops.sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
}

export class Contour {
  constructor() { this.reset(); }
  reset() { this.open = null; this.key = -1; this.shape = null; }

  /** { path, x, y, area } with the path in cell units centred on the region, or null while nothing is open. */
  of(game) {
    if (this.open === game.open && this.key === game.opened) return this.shape;
    this.open = game.open; this.key = game.opened;
    const { cols, rows } = game.track, outer = outline(cols, rows, game.open).filter((l) => l.area > 0);
    if (!outer.length) return (this.shape = null);
    const keep = outer; // Disconnected single-cell patches belong to the player too.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { points } of keep) for (const p of points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const x = (x0 + x1) / 2, y = (y0 + y1) / 2, path = new Path2D();
    for (const { points } of keep) {
      points.forEach((p, i) => {
        path[i ? 'lineTo' : 'moveTo'](p.x - p.ax * CUT - x, p.y - p.ay * CUT - y);
        path.lineTo(p.x + p.bx * CUT - x, p.y + p.by * CUT - y);
      });
      path.closePath();
    }
    return (this.shape = { path, x, y, w: x1 - x0, h: y1 - y0, area: keep.reduce((n, l) => n + l.area, 0) });
  }
}
