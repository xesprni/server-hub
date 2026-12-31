import { views, inView, type Point, type Focus } from "./projection.ts";

export type Anchor = Point & { id: string; probe?: boolean };
export type Box = Point & { w: number; h: number };
export type Position = Anchor & { box?: Box; radius: number; pad?: number };
type Offset = readonly [number, number];

function size(
  focus: Focus,
  small: boolean,
  probe: boolean,
): [number, number, number] {
  if (focus === "global") {
    if (small) return probe ? [78, 24, 4.5] : [94, 32, 4.5];
    return probe ? [62, 18, 3.6] : [68, 22, 3.6];
  }
  const sizes: Record<Exclude<Focus, "global">, [number, number, number]> = {
    asia: probe ? [35, 11.5, 2] : [38, 13, 2],
    europe: probe ? [28, 9.5, 1.7] : [30, 10.5, 1.7],
    namerica: probe ? [30, 10.5, 1.8] : [33, 11.5, 1.8],
  };
  return sizes[focus];
}
// Sector preferences keep the main island chains and the Great Lakes
// visible. These offsets position labels only, never the geographic marks.
function preference(p: Anchor, view: Focus, compact: boolean): Offset {
  const { x, y } = p;
  if (p.probe)
    return view === "global" ? (compact ? [-89, -10] : [-77, -6]) : [-47, -2];
  if (inView(p, views.namerica) && x < 230) {
    const upper = y < 157;
    if (view === "namerica") return upper ? [-43, -14] : [-48, 11];
    return upper
      ? compact
        ? [-87, -26]
        : [-75, -18]
      : compact
        ? [-92, 24]
        : [-80, 19];
  }
  if (inView(p, views.europe)) {
    if (view === "europe") return x < 510 ? [-42, -13] : [42, -6];
    return x < 510
      ? compact
        ? [-92, -25]
        : [-80, -19]
      : compact
        ? [84, -12]
        : [74, -8];
  }
  if (inView(p, views.asia)) {
    if (x > 865) return view === "asia" ? [48, -1] : [64, -1];
    if (y < 156)
      return view === "asia" ? [-7, -29] : compact ? [-7, -65] : [-9, -59];
    if (y > 238)
      return view === "asia" ? [-42, 10] : compact ? [-84, 18] : [-72, 16];
    return view === "asia" ? [-41, 5] : compact ? [-83, 9] : [-71, 5];
  }
  if (x > 825 && y > 305) return compact ? [26, -54] : [32, -50];
  return view === "global" ? [85, -10] : [44, -8];
}
export function overlaps(a: Box, b: Box, gap: number) {
  return (
    Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap &&
    Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap
  );
}
export function layout(anchors: Anchor[], focus: Focus, small: boolean) {
  const bounds = views[focus],
    [x, y, width, height] = bounds;
  const scale = focus === "global" ? 1 : width / 600;
  const gap = 10;
  const visible = anchors
    .filter((p) => inView(p, bounds))
    .sort(
      (a, b) =>
        Number(!!b.probe) - Number(!!a.probe) ||
        a.y - b.y ||
        a.x - b.x ||
        a.id.localeCompare(b.id),
    );
  const occupied: Box[] = visible.map((p) => ({
    ...p,
    w: 10 * scale,
    h: 10 * scale,
  }));
  const positions: Position[] = [];
  const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(value, max));
  for (const p of visible) {
    const [w, h, radius] = size(focus, small, !!p.probe);
    const place = (dx: number, dy: number) => {
      const box = {
        x: clamp(p.x + dx, x + w / 2 + 6, x + width - w / 2 - 6),
        y: clamp(p.y + dy, y + h / 2 + 6, y + height - h / 2 - 6),
        w,
        h,
      };
      return occupied.some((other) => overlaps(box, other, gap))
        ? undefined
        : box;
    };
    const [dx, dy] = preference(p, focus, small);
    let box = place(dx, dy);
    for (let ring = 0; !box && ring < 12; ring++) {
      const reachX = (w + gap) * (1 + ring * 0.55),
        reachY = (h + gap) * (1 + ring * 0.66);
      const side = dx > 0 ? 1 : -1,
        vertical = dy > 0 ? 1 : -1;
      const order = [
        [side, 0],
        [0, vertical],
        [0, -vertical],
        [-side, 0],
        [side, vertical],
        [side, -vertical],
        [-side, vertical],
        [-side, -vertical],
      ];
      // Stagger adjacent rings so nearby anchors do not all share
      // the same eight straight leaders in a dense cluster.
      const angle = ((ring % 4) * Math.PI) / 16;
      for (const [sx, sy] of order) {
        box = place(
          (sx * Math.cos(angle) - sy * Math.sin(angle)) * reachX,
          (sx * Math.sin(angle) + sy * Math.cos(angle)) * reachY,
        );
        if (box) break;
      }
    }
    if (box) occupied.push(box);
    // A remaining dense cluster keeps its real marker and list control.
    positions.push({ ...p, box, radius });
  }
  // Expand the touch surface vertically into unused space without overlapping
  // another callout, its clickable region or a true anchor.
  for (const p of positions) {
    const b = p.box;
    if (!b || p.probe) continue;
    let room = Math.min(b.y - y, y + height - b.y) - b.h / 2 - 1;
    for (const other of occupied) {
      if (other === b || Math.abs(other.x - b.x) > (b.w + other.w) / 2)
        continue;
      room = Math.min(
        room,
        (Math.abs(other.y - b.y) - (b.h + other.h) / 2 - 1) / 2,
      );
    }
    p.pad = Math.max(0, Math.min(room, (small ? 18 : 7) * scale));
  }
  return positions;
}
export function leader(anchor: Point, box: Box) {
  const dx = anchor.x - box.x,
    dy = anchor.y - box.y;
  const horizontal = Math.abs(dx) * box.h >= Math.abs(dy) * box.w;
  const x = box.x + (horizontal ? (Math.sign(dx) * box.w) / 2 : 0);
  const y = box.y + (horizontal ? 0 : (Math.sign(dy) * box.h) / 2);
  const bend =
    Math.abs(x - anchor.x) > 14 && Math.abs(y - anchor.y) > 6
      ? "L" + (anchor.x + x) / 2 + " " + y
      : "";
  return "M" + anchor.x + " " + anchor.y + bend + "L" + x + " " + y;
}
