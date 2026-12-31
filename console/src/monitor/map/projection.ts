import type { Coordinates } from "./coordinates.ts";
// Equirectangular. The offline builder imports this same function with Node.
export type Point = { x: number; y: number };
export type Bounds = readonly [number, number, number, number];
export const views = {
  global: [0, 0, 1000, 460],
  asia: [670, 76, 330, 232],
  europe: [394, 34, 260, 148],
  namerica: [46, 60, 290, 156],
} as const;
export type Focus = keyof typeof views;
export const south = -56.5,
  north = 83.5;
export const rad = Math.PI / 180;

export const onGlobe = (p: Coordinates) => p.lat >= south && p.lat <= north;
export const inView = ({ x, y }: Point, [left, top, width, height]: Bounds) =>
  x >= left && x <= left + width && y >= top && y <= top + height;

// An exact world rectangle, including the west and east meridians. Do
// not clamp a host coordinate to the nearest visible point.
export function projectLonLat(lon: number, lat: number): Point {
  return {
    x: ((lon + 180) * views.global[2]) / 360,
    y: ((north - lat) * views.global[3]) / (north - south),
  };
}
export const svgPoint = ({ x, y }: Point) =>
  Number(x.toFixed(3)) + "," + Number(y.toFixed(3));
const line = (a: Point, b: Point) => "M" + svgPoint(a) + "L" + svgPoint(b);
const parallel = (lat: number) =>
  line(projectLonLat(-180, lat), projectLonLat(180, lat));
const meridian = (lon: number) =>
  line(projectLonLat(lon, north), projectLonLat(lon, south));
export const grid =
  Array.from({ length: 11 }, (_, i) => meridian((i - 5) * 30)).join("") +
  [-30, 30, 60].map(parallel).join("");
export const equator = parallel(0);
