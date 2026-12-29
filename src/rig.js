// The skeleton: 20 parts cut from one atlas, joints exactly as in the artist's assemble.py.
//
// Origin top left, y down, clockwise degrees. A joint sits at its parent's pivot plus the rotated, scaled anchor.
// Every node carries its own absolute scale: it is never multiplied by the scale of its parent.
// On top of that, arms, legs and ears can bend. A bent part is drawn as rigid pieces joined by thin turning slices.
import { clamp, surface } from './gfx.js';

const RAD = Math.PI / 180;
const HIDDEN = 'pupil_mask';
export const SOLE = 1595, MIDDLE = 882, TALL = 1430; // rig units: where the shoes stand, the body's centre line, its height

/** Joint limits in degrees, local to the parent. Outside of these the hidden overlap of two parts runs out. */
export const LIMITS = Object.freeze({
  torso: [-30, 30], head_base: [-30, 30], ear_left: [-45, 45], ear_right: [-45, 45],
  arm_right: [-12, 157], arm_left: [-157, 12], leg_right: [-8, 60], leg_left: [-60, 8],
});
/** Where parts bend, in source pixels along `axis`, counted away from the pivot in direction `dir`. */
const FLEX = {
  arm_right: { axis: 1, dir: 1, zones: [[330, 560]] }, arm_left: { axis: 1, dir: 1, zones: [[330, 560]] },
  leg_right: { axis: 1, dir: 1, zones: [[430, 590], [745, 835]] }, leg_left: { axis: 1, dir: 1, zones: [[430, 590], [745, 835]] },
  ear_left: { axis: 0, dir: -1, zones: [[500, 40]] }, ear_right: { axis: 1, dir: -1, zones: [[380, 40]] },
};
const FINE = 0.8; // degrees one slice may turn; coarser steps leave visible teeth on the outline
const KNEE = 510, ANKLE = 790;

export const turn = (x, y, deg) => { const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD); return [x * c - y * s, x * s + y * c]; };

export class Rig {
  constructor(data, atlas) {
    this.nodes = data.nodes; this.atlas = atlas; this.eyes = data.eyes; this.gaze = data.gaze_limits_px;
    this.names = Object.keys(data.nodes);
    this.order = [...this.names].sort((a, b) => data.nodes[a].z - data.nodes[b].z).filter((name) => name !== HIDDEN);
    this.flex = {};
    for (const [name, { axis, dir, zones }] of Object.entries(FLEX)) {
      const { pivot, scale, size } = this.nodes[name], at = (px) => (px - pivot[axis]) * scale[axis] * dir;
      this.flex[name] = { axis, dir, zones: zones.map((zone) => zone.map(at)), from: at(dir > 0 ? 0 : size[axis]), to: at(dir > 0 ? size[axis] : 0) };
    }
    const leg = this.nodes.leg_right, along = (px) => (px - leg.pivot[1]) * leg.scale[1];
    this.thigh = along(KNEE); this.shin = along(ANKLE) - this.thigh;
  }

  /** Joint positions and world angles. angles: degrees added to each node's own, shift: rig units in the parent's frame. */
  world(angles = {}, shift = {}, only = this.names) {
    const out = {};
    for (const name of only) {
      const n = this.nodes[name], move = shift[name];
      let [x, y] = n.anchor, a = n.angle + (angles[name] || 0);
      if (n.parent) {
        const p = this.nodes[n.parent], w = (out[n.parent] ??= this.world(angles, shift, [n.parent])[n.parent]);
        [x, y] = turn((x - p.pivot[0]) * p.scale[0] + (move ? move[0] : 0), (y - p.pivot[1]) * p.scale[1] + (move ? move[1] : 0), w.a);
        x += w.x; y += w.y; a += w.a;
      } else if (move) { x += move[0]; y += move[1]; }
      out[name] = { x, y, a };
    }
    return out;
  }

  /** Cuts a bent part into slices { from, to, x, y, a }: position and angle of each slice in rig units. */
  slices(name, joint, bend = []) {
    const { axis, dir, zones, from, to } = this.flex[name], list = [];
    let { x, y, a } = joint, at = 0;
    const add = (end, start = at) => {
      list.push({ from: start, to: end, at, x, y, a });
      const [dx, dy] = axis ? turn(0, dir * (end - at), a) : turn(dir * (end - at), 0, a);
      x += dx; y += dy; at = end;
    };
    let first = true;
    zones.forEach(([start, stop], i) => {
      add(start, first ? from : at); first = false;
      const deg = bend[i] || 0, n = Math.max(1, Math.ceil(Math.abs(deg) / FINE));
      for (let k = 0; k < n; k++) { a += deg / (n + 1); add(start + ((stop - start) * (k + 1)) / n); }
      a += deg / (n + 1);
    });
    add(to);
    return list;
  }

  /** A point on a part: `along` source pixels on its axis, `across` rig units to the side. */
  point(name, joint, bend, along, across = 0) {
    const { axis, dir } = this.flex[name], { pivot, scale } = this.nodes[name], d = (along - pivot[axis]) * scale[axis] * dir;
    const list = this.slices(name, joint, bend), s = list.find((slice) => d <= slice.to) || list[list.length - 1];
    const [dx, dy] = axis ? turn(across, dir * (d - s.at), s.a) : turn(dir * (d - s.at), across, s.a);
    return { x: s.x + dx, y: s.y + dy, a: s.a };
  }

  /**
   * Bends a leg so that its ankle reaches (x, y) and the shoe keeps the world angle `foot`. Knees point outwards.
   * hip: joint of the leg, body: world angle of the torso. Returns the hip angle local to the torso and [knee, ankle].
   */
  reach(name, hip, x, y, foot, body) {
    const out = name === 'leg_right' ? 1 : -1, [low, high] = LIMITS[name], { thigh, shin } = this, longest = (thigh + shin) * 0.9995;
    let tx = x, ty = y, local = 0, bend = [0, 0];
    for (let pass = 0; pass < 3; pass++) {
      let dx = tx - hip.x, dy = ty - hip.y;
      const far = Math.hypot(dx, dy) || 1, d = clamp(far, 120, longest);
      const line = Math.atan2(-dx, dy) / RAD;
      const a = Math.acos(clamp((thigh * thigh + d * d - shin * shin) / (2 * thigh * d), -1, 1)) / RAD, b = Math.acos(clamp((shin * shin + d * d - thigh * thigh) / (2 * shin * d), -1, 1)) / RAD;
      local = clamp(line + a * out - body, low, high);
      const upper = local + body, lower = line - b * out;
      bend = [lower - upper, foot - lower];
      if (pass === 2) break;
      const end = this.point(name, { x: hip.x, y: hip.y, a: upper }, bend, ANKLE);
      // The soft knee cuts the corner a little, so aim past the target by what is missing.
      const goal = far > d ? [hip.x + (dx / far) * d, hip.y + (dy / far) * d] : [tx, ty];
      if (pass === 0) { dx = goal[0] - end.x; dy = goal[1] - end.y; tx += dx; ty += dy; }
    }
    return { local, bend };
  }

  // ---- drawing --------------------------------------------------------------------------------
  part(g, name, joint, stretch = 1) {
    const { pivot: [px, py], scale: [sx, sy], size: [w, h], atlas: [ax, ay, aw, ah] } = this.nodes[name];
    g.save(); g.translate(joint.x, joint.y); g.rotate(joint.a * RAD);
    if (stretch !== 1) g.scale(1, stretch);
    g.drawImage(this.atlas, ax, ay, aw, ah, -px * sx, -py * sy, w * sx, h * sy);
    g.restore();
  }
  bent(g, name, joint, bend) {
    const { axis, dir } = this.flex[name], { pivot, scale, size, atlas: [ax, ay, aw, ah] } = this.nodes[name];
    const start = -pivot[axis] * scale[axis], long = size[axis] * scale[axis], pixels = axis ? ah : aw;
    const side = -pivot[1 - axis] * scale[1 - axis], wide = size[1 - axis] * scale[1 - axis];
    const list = this.slices(name, joint, bend), last = list.length - 1, reach = Math.max(-side, side + wide);
    list.forEach((s, i) => {
      // Each slice reaches under the next one, far enough to fill the wedge on the outside of the bend.
      const to = i < last ? s.to + 2 + reach * Math.abs(list[i + 1].a - s.a) * RAD : s.to, a = dir > 0 ? s.from : -to, b = dir > 0 ? to : -s.from;
      const p0 = ((a - start) / long) * pixels, p1 = Math.min(pixels, ((b - start) / long) * pixels), shift = dir * s.at;
      if (p1 - p0 < 0.01) return;
      g.save(); g.translate(s.x, s.y); g.rotate(s.a * RAD);
      const length = ((p1 - p0) / pixels) * long;
      if (axis) g.drawImage(this.atlas, ax, ay + p0, aw, p1 - p0, side, a - shift, wide, length);
      else g.drawImage(this.atlas, ax + p0, ay, p1 - p0, ah, a - shift, side, length, wide);
      g.restore();
    });
  }
  /** Pupils moved by the gaze and cut to the shape of the open eye. Never leaves the white. */
  pupils(dx, dy) {
    const { atlas: [ax, ay, w, h], size } = this.nodes.pupils_gold, [mx, my] = this.nodes[HIDDEN].atlas;
    this.lens ??= surface(w, h);
    const key = `${dx.toFixed(1)},${dy.toFixed(1)}`;
    if (key !== this.lensAt) {
      const g = this.lens.getContext('2d');
      this.lensAt = key;
      g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, w, h);
      g.drawImage(this.atlas, ax, ay, w, h, (clamp(dx, -this.gaze[0], this.gaze[0]) * w) / size[0], (clamp(dy, -this.gaze[1], this.gaze[1]) * h) / size[1], w, h);
      g.globalCompositeOperation = 'destination-in'; g.drawImage(this.atlas, mx, my, w, h, 0, 0, w, h);
    }
    return this.lens;
  }
  /** g is scaled to rig units. look: { eyes, mouth, gaze: [x, y] in source pixels, lid 0..1, pop 0..1 } */
  draw(g, world, bends = {}, { eyes = 'open', mouth = 'fang', gaze = [0, 0], lid = 1, pop = 1 } = {}) {
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    if (lid < 0.45) { eyes = 'blink'; lid = 1; } // nearly shut: the drawn closed lids, not a crushed eye
    for (const name of this.order) {
      const joint = world[name];
      if (name.startsWith('mouth_')) { if (name === `mouth_${mouth}`) this.part(g, name, joint, pop); continue; }
      if (name.startsWith('eyes_') || name === 'pupils_gold') {
        if (!this.eyes[eyes].includes(name)) continue;
        if (name === 'pupils_gold') {
          const { pivot: [px, py], scale: [sx, sy], size: [w, h] } = this.nodes[name];
          g.save(); g.translate(joint.x, joint.y); g.rotate(joint.a * RAD); g.scale(1, lid);
          g.drawImage(this.pupils(gaze[0], gaze[1]), -px * sx, -py * sy, w * sx, h * sy); g.restore();
        } else this.part(g, name, joint, lid);
        continue;
      }
      if (bends[name]) this.bent(g, name, joint, bends[name]); else this.part(g, name, joint);
    }
  }
}
