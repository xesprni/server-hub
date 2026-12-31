export type Coordinates = { lon: number; lat: number };
export function coordinates(lon: unknown, lat: unknown): Coordinates | null {
  if (
    typeof lon !== "number" ||
    typeof lat !== "number" ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    Math.abs(lon) > 180 ||
    Math.abs(lat) > 90
  )
    return null;
  return { lon, lat };
}
export function probeOrigin(config?: string) {
  const fields = config?.split(",").map((s) => s.trim());
  if (
    fields?.length !== 2 ||
    fields.some((s) => !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))
  )
    return null;
  return coordinates(Number(fields[1]), Number(fields[0]));
}
