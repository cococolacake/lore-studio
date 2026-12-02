// One step of the connection graph's physics: dots push apart, links pull together, everything drifts to the middle.
// Kept apart from the drawing so a test can run it on a big, heavily pinned graph.

// below this gap the push stops growing, or two dots dropped on each other fling apart
const NEAR = 16;
// a dot never moves further than this in one frame, so a sudden pull can't throw it off screen
const MAX_SPEED = 30;

export function step(shown, edges, opts, alpha, held) {
  const N = shown.length, sp = opts.spacing;
  const push = 2600 * sp * sp, near2 = NEAR * NEAR * sp * sp, far2 = 250000 * sp * sp;
  const still = (n) => n === held || n.pinned;
  for (let i = 0; i < N; i++) {
    const a = shown[i];
    for (let j = i + 1; j < N; j++) {
      const b = shown[j];
      let dx = a.x - b.x, dy = a.y - b.y;
      // exactly on top of each other there's no direction to push in, so pick one
      if (!dx && !dy) { const t = (i * 7 + j) * 2.4; dx = Math.cos(t) * 0.1; dy = Math.sin(t) * 0.1; }
      const d2 = dx * dx + dy * dy;
      if (d2 > far2) continue;
      const d = Math.sqrt(d2);
      const f = (push / Math.max(d2, near2)) * alpha;
      dx /= d; dy /= d;
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
  }
  // a dot with many links would get yanked by all of them at once and overshoot, so each link moves
  // the less linked end more, and only the free end when the other one is pinned or held
  const count = new Map();
  for (const [a, b] of edges) { count.set(a, (count.get(a) || 0) + 1); count.set(b, (count.get(b) || 0) + 1); }
  for (const [a, b, k] of edges) {
    const tag = k === "tag";
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const f = ((d - (tag ? 110 : 85) * sp) / d) * (tag ? 0.024 * opts.tagPull : 0.07) * alpha / Math.min(count.get(a), count.get(b));
    let share = count.get(a) / (count.get(a) + count.get(b));
    if (still(a)) share = 1; else if (still(b)) share = 0;
    b.vx -= dx * f * share; b.vy -= dy * f * share;
    a.vx += dx * f * (1 - share); a.vy += dy * f * (1 - share);
  }
  for (const n of shown) {
    if (still(n)) { n.vx = n.vy = 0; continue; }
    n.vx -= n.x * 0.004 * alpha; n.vy -= n.y * 0.004 * alpha;
    const v = Math.hypot(n.vx, n.vy);
    if (v > MAX_SPEED) { n.vx *= MAX_SPEED / v; n.vy *= MAX_SPEED / v; }
    n.x += n.vx; n.y += n.vy;
    n.vx *= 0.6; n.vy *= 0.6;
  }
}
