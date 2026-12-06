/** Orthogonal connector routing that leads lines around the table cards. */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A connection row of a card; the line may leave on its left or right side. */
export interface Port {
  x: number;
  width: number;
  y: number;
}

/** Point on the side edge of a card; `dir` points away from the card. */
export interface Anchor {
  x: number;
  y: number;
  dir: 1 | -1;
}

export type Point = [number, number];

export interface Route {
  from: Anchor;
  to: Anchor;
  points: Point[];
}

const STUB = 24;
const MARGIN = 16;
const LANE = 18;
const BEND_COST = 40;

const segmentKey = (a: Point, b: Point) => {
  const [p, q] = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? [a, b] : [b, a];
  return `${p[0]},${p[1]},${q[0]},${q[1]}`;
};

const sortedUnique = (values: number[]) =>
  Array.from(new Set(values.filter((v) => v >= 2).map(Math.round))).sort((a, b) => a - b);

function anchorsOf(port: Port): Anchor[] {
  return [
    { x: port.x, y: Math.round(port.y), dir: -1 },
    { x: port.x + port.width, y: Math.round(port.y), dir: 1 },
  ];
}

class Queue {
  private items: { cost: number; state: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(cost: number, state: number) {
    const items = this.items;
    items.push({ cost, state });
    for (let i = items.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (items[parent].cost <= items[i].cost) break;
      [items[parent], items[i]] = [items[i], items[parent]];
      i = parent;
    }
  }
  pop() {
    const items = this.items;
    const top = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      for (let i = 0; ; ) {
        let next = i;
        for (const child of [2 * i + 1, 2 * i + 2]) {
          if (child < items.length && items[child].cost < items[next].cost) next = child;
        }
        if (next === i) break;
        [items[next], items[i]] = [items[i], items[next]];
        i = next;
      }
    }
    return top;
  }
}

function simplify(points: Point[]): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    const a = result[result.length - 2];
    const b = result[result.length - 1];
    if (b && b[0] === point[0] && b[1] === point[1]) continue;
    if (a && ((a[0] === b[0] && b[0] === point[0]) || (a[1] === b[1] && b[1] === point[1]))) {
      result.pop();
    }
    result.push(point);
  }
  return result;
}

/**
 * A* search on a grid spanned by the card edges. `used` collects the segments of
 * earlier routes so that further lines prefer their own lane.
 */
export function routeConnector(
  source: Port,
  target: Port,
  obstacles: Rect[],
  used: Set<string> = new Set()
): Route {
  const blocked = obstacles.map((o) => ({
    left: o.x - MARGIN,
    right: o.x + o.width + MARGIN,
    top: o.y - MARGIN,
    bottom: o.y + o.height + MARGIN,
  }));
  const starts = anchorsOf(source);
  const goals = anchorsOf(target);
  const stubX = (a: Anchor) => Math.round(a.x + a.dir * STUB);

  const stubs = [...starts, ...goals].map(stubX);
  const xs = sortedUnique([
    ...stubs,
    (stubX(starts[1]) + stubX(goals[0])) / 2,
    (stubX(goals[1]) + stubX(starts[0])) / 2,
    ...blocked.flatMap((r) => [r.left, r.left - LANE, r.right, r.right + LANE]),
  ]);
  const ys = sortedUnique([
    starts[0].y,
    goals[0].y,
    ...blocked.flatMap((r) => [r.top, r.top - LANE, r.bottom, r.bottom + LANE]),
  ]);

  const crosses = (a: Point, b: Point) =>
    blocked.some(
      (r) =>
        Math.max(a[0], b[0]) > r.left + 0.5 &&
        Math.min(a[0], b[0]) < r.right - 0.5 &&
        Math.max(a[1], b[1]) > r.top + 0.5 &&
        Math.min(a[1], b[1]) < r.bottom - 0.5
    );

  const width = xs.length;
  // state = (grid point, orientation of the incoming segment: 0 horizontal, 1 vertical)
  const encode = (ix: number, iy: number, axis: number) => (iy * width + ix) * 2 + axis;
  const best = new Map<number, number>();
  const previous = new Map<number, number>();
  const origin = new Map<number, Anchor>();
  const queue = new Queue();

  for (const anchor of starts) {
    const ix = xs.indexOf(stubX(anchor));
    const iy = ys.indexOf(anchor.y);
    if (ix === -1 || iy === -1) continue;
    const state = encode(ix, iy, 0);
    best.set(state, 0);
    origin.set(state, anchor);
    queue.push(0, state);
  }

  let found: { cost: number; state: number; anchor: Anchor } | null = null;
  while (queue.size > 0) {
    const { cost, state } = queue.pop();
    if (cost > (best.get(state) ?? Infinity)) continue;
    if (found && cost >= found.cost) break;
    const axis = state % 2;
    const index = (state - axis) / 2;
    const ix = index % width;
    const iy = (index - ix) / width;

    for (const goal of goals) {
      if (xs[ix] !== stubX(goal) || ys[iy] !== goal.y) continue;
      const total = cost + (axis === 1 ? BEND_COST : 0);
      if (!found || total < found.cost) found = { cost: total, state, anchor: goal };
    }

    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = ix + dx;
      const ny = iy + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= ys.length) continue;
      const from: Point = [xs[ix], ys[iy]];
      const to: Point = [xs[nx], ys[ny]];
      if (crosses(from, to)) continue;
      const nextAxis = dy === 0 ? 0 : 1;
      const length = Math.abs(to[0] - from[0]) + Math.abs(to[1] - from[1]);
      const total =
        cost + length + (nextAxis !== axis ? BEND_COST : 0) + (used.has(segmentKey(from, to)) ? length * 0.6 : 0);
      const next = encode(nx, ny, nextAxis);
      if (total < (best.get(next) ?? Infinity)) {
        best.set(next, total);
        previous.set(next, state);
        queue.push(total, next);
      }
    }
  }

  if (!found) {
    // Cards overlap so much that no free path exists: draw a simple connection
    const from = starts[1];
    const to = goals[1];
    const x = Math.max(stubX(from), stubX(to));
    return { from, to, points: [[from.x, from.y], [x, from.y], [x, to.y], [to.x, to.y]] };
  }

  const path: Point[] = [];
  let state = found.state;
  for (;;) {
    const index = Math.floor(state / 2);
    path.unshift([xs[index % width], ys[Math.floor(index / width)]]);
    const before = previous.get(state);
    if (before === undefined) break;
    state = before;
  }
  const from = origin.get(state)!;
  const to = found.anchor;
  for (let i = 1; i < path.length; i++) used.add(segmentKey(path[i - 1], path[i]));

  return { from, to, points: simplify([[from.x, from.y], ...path, [to.x, to.y]]) };
}

/** Middle of the longest segment, used to place the label. */
export function labelPosition(points: Point[]): Point {
  let result: Point = points[0];
  let longest = -1;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const length = Math.abs(bx - ax) + Math.abs(by - ay);
    if (length > longest) {
      longest = length;
      result = [(ax + bx) / 2, (ay + by) / 2];
    }
  }
  return result;
}
