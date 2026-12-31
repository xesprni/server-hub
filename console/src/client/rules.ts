import type { Row } from "../models";
const list = (s: string) => [...new Set(s.split(/[,， ]+/).filter(Boolean))];
export function parseMonitor(
  form: FormData,
  kind: "rules" | "asset",
  original: Row,
) {
  const val = (key: string) => String(form.get(key) ?? "").trim();
  const num = (key: string) => Number(val(key));
  const date = (key: string) =>
    val(key) ? Math.floor(new Date(val(key)).getTime() / 1000) : 0;
  if (kind === "asset") {
    const region = val("region");
    return {
      region,
      lat: region && val("lat") ? num("lat") : null,
      lon: region && val("lon") ? num("lon") : null,
      tags: list(val("tags")),
      cycle: val("cycle"),
      price: num("price"),
      currency: val("currency"),
      expires: date("expires"),
      lead: num("lead"),
    };
  }
  const targets: Record<string, Row> = {};
  const previous = (original.targets ?? {}) as Record<string, Row>;
  for (const k of form.keys()) {
    if (!k.startsWith("max.")) continue;
    const id = k.slice(4);
    const target = { ...(Object.hasOwn(previous, id) ? previous[id] : {}) };
    for (const key of ["max", "failures"]) {
      const name = key + "." + id;
      if (val(name)) target[key] = num(name);
      else delete target[key];
    }
    if (Object.keys(target).length) targets[id] = target;
  }
  const rules: Row = {
    ...original,
    targets,
    channels: form.getAll("channels"),
    resources: form.getAll("resources"),
    probes: list(val("probes")),
    recovery: form.has("recovery"),
    recipient: val("recipient"),
    priority: val("priority"),
    muteUntil: date("muteUntil"),
  };
  for (const k of ["idle", "fast", "offline", "failures"]) rules[k] = num(k);
  if (val("max")) rules.max = num("max");
  else delete rules.max;
  return rules;
}
