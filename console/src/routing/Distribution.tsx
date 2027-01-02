import { newKey } from "./model";
import { useEffect, useState } from "react";
import { txt as t } from "../locale";
import { nameOf, targets, initialTarget } from "./groups/schema";
import type { Spec, Source, FileRow, Extra } from "./model";

export function Exceptions({
  values,
  update,
}: {
  values: string[];
  update: (items: string[]) => void;
}) {
  const [text, set] = useState(() =>
    values.map((v) => v.replace(/^DOMAIN,/, "")).join("\n"),
  );
  useEffect(() => {
    set((prev) => {
      const normalized = prev
        .split("\n")
        .map((v) => v.trim())
        .filter(Boolean)
        .map((v) => "DOMAIN," + v);
      return JSON.stringify(normalized) === JSON.stringify(values)
        ? prev
        : values.map((v) => v.replace(/^DOMAIN,/, "")).join("\n");
    });
  }, [values]);
  return (
    <textarea
      rows={9}
      value={text}
      onChange={(e) => {
        set(e.target.value);
        update(
          e.target.value
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)
            .map((s) => "DOMAIN," + s),
        );
      }}
    />
  );
}

type Extras = Record<string, Extra>;
type Unions = NonNullable<Spec["distribution"]>["combine"];
function used(s: Spec["sources"][number], extra: Extras, combine: Unions) {
  return (
    s.items.length > 0 ||
    Object.values(combine ?? {})
      .flat()
      .some((b) => b.sourceId === s.id) ||
    Object.values(extra).some(
      (b) => typeof b !== "string" && b.sourceId === s.id,
    )
  );
}
export function boundExtras(spec: Spec, all: Source[]): Extras {
  return Object.fromEntries(
    Object.entries(spec.distribution?.extra || {}).map(([name, x]) => {
      if (typeof x !== "string") return [name, x];
      const match = all.filter(
        (s) =>
          spec.sources.some((sel) => sel.id === s.id) &&
          s.origin.adapter === (x.startsWith("local/") ? "v2fly" : "meta"),
      );
      return [
        name,
        match.length === 1 ? { sourceId: match[0].id, path: x } : x,
      ];
    }),
  );
}
export function extraBinding(
  spec: Spec,
  alias: string,
  binding?: Exclude<Extra, string>,
): Partial<Spec> {
  if (!spec.distribution) return {};
  const extra = { ...spec.distribution.extra };
  if (binding) extra[alias] = binding;
  else delete extra[alias];
  const sources = spec.sources.filter((s) =>
    used(s, extra, spec.distribution?.combine),
  );
  if (binding && !sources.some((s) => s.id === binding.sourceId))
    sources.push({ id: binding.sourceId, items: [] });
  return { sources, distribution: { ...spec.distribution, extra } };
}
function trims(
  d: NonNullable<Spec["distribution"]>,
  aliases: Record<string, string>,
  prior: string,
) {
  return (
    !Object.keys(aliases).some(
      (p) => (d.dns.includes(p) ? p.slice(4) : p) === prior,
    ) &&
    !Object.values(d.extra).some(
      (e) => (typeof e === "string" ? e : e.path) === prior,
    )
  );
}

export function canPick(s: Source, dns = false) {
  if (
    !s.enabled ||
    !s.version ||
    s.summary.referenceOnly ||
    s.origin.adapter === "publication"
  )
    return false;
  return (dns ? s.summary.canDeliverDns : s.summary.canDeliver) === true;
}

export function ingredients(
  spec: Spec,
  alias: string,
  items: Exclude<Extra, string>[],
): Partial<Spec> {
  const d = spec.distribution;
  if (!d) return {};
  const combine = { ...d.combine };
  if (items.length) combine[alias] = items;
  else delete combine[alias];
  const sources = spec.sources.filter((s) => used(s, d.extra, combine));
  for (const item of items)
    if (!sources.some((s) => s.id === item.sourceId))
      sources.push({ id: item.sourceId, items: [] });
  return { sources, distribution: { ...d, combine } };
}
export function canSwitch(spec: Spec, sourceId: number, next: Source) {
  if (next.id === sourceId) return true;
  const sel = spec.sources.find((s) => s.id === sourceId);
  if (!sel) return false;
  const roles = sel.items.filter((i) => i.enabled).map((i) => i.path);
  for (const e of [
    ...Object.values(spec.distribution?.extra ?? {}),
    ...Object.values(spec.distribution?.combine ?? {}).flat(),
  ])
    if (typeof e !== "string" && e.sourceId === sourceId) roles.push(e.path);
  return (
    roles.length > 0 &&
    roles.every(
      (path) =>
        canPick(next, spec.distribution?.dns.includes(path)) &&
        (!next.summary.permittedFiles ||
          next.summary.permittedFiles.includes(path)),
    )
  );
}
// The operator selects the replacement, never substitute a similar list.
export function replaceSet(
  spec: Spec,
  alias: string,
  source: Source,
  row: FileRow,
): Partial<Spec> {
  const { distribution: d, policy: p } = spec;
  if (!d || !p) return {};
  const old = Object.keys(d.aliases).find((key) => d.aliases[key] === alias);
  if (!old)
    return extraBinding(spec, alias, {
      sourceId: source.id,
      path: row.path,
      pin: row.sha256,
    });
  const item = spec.sources.flatMap((s) => s.items).find((i) => i.path === old);
  if (!item) return {};
  const path = d.dns.includes(old) ? "dns/" + row.path : row.path;
  if (path !== old && Object.hasOwn(d.aliases, path))
    throw Error(t("该路径已使用", "Path already in use"));
  const sources = spec.sources.map((s) => ({
    ...s,
    items: s.items.filter((i) => i.path !== old),
  }));
  let dest = sources.find((s) => s.id === source.id);
  if (!dest) {
    dest = { id: source.id, items: [] };
    sources.push(dest);
  }
  dest.items.push({ ...item, path, pin: row.sha256 });
  const swap = (v: string) => (v === old ? path : v);
  const aliases = { ...d.aliases };
  delete aliases[old];
  aliases[path] = alias;
  const omit = { ...d.profile.omit };
  const prior = d.dns.includes(old) ? old.slice(4) : old;
  const addresses = { ...d.addresses };
  const dns = d.dns.map(swap);
  if (path !== old && addresses[old]) {
    addresses[path] = addresses[old];
    delete addresses[old];
  }
  if (omit[prior] && prior !== row.path) {
    omit[row.path] = [...new Set([...(omit[row.path] || []), ...omit[prior]])];
    if (trims({ ...d, dns }, aliases, prior)) delete omit[prior];
  }
  return {
    sources: sources.filter((s) => used(s, d.extra, d.combine)),
    policy: {
      ...p,
      order: p.order.map(swap),
      reject: p.reject.map(swap),
      direct: p.direct.map(swap),
    },
    distribution: {
      ...d,
      aliases,
      profile: { ...d.profile, ads: swap(d.profile.ads), omit },
      terminalSet: swap(d.terminalSet),
      addresses,
      dns,
      noResolve: d.noResolve.map(swap),
    },
  };
}

export function appendSet(spec: Spec, s: Source, row: FileRow): Partial<Spec> {
  const { distribution: d, policy: p } = spec;
  if (!d || !p) return {};
  if (Object.hasOwn(d.aliases, row.path))
    throw Error(t("该路径已使用", "Path already in use"));
  const item = { path: row.path, target: initialTarget(spec), enabled: true };
  const order = [...p.order];
  order.splice(d.terminalSet ? order.length - 1 : order.length, 0, row.path);
  const sources = spec.sources.some((x) => x.id === s.id)
    ? spec.sources.map((x) =>
        x.id === s.id ? { ...x, items: [...x.items, item] } : x,
      )
    : [...spec.sources, { id: s.id, items: [item] }];
  return {
    sources,
    policy: { ...p, order },
    distribution: {
      ...d,
      aliases: { ...d.aliases, [row.path]: "set-" + newKey() },
      noResolve:
        row.kind === "geoip" || s.origin.adapter === "cidr"
          ? [...d.noResolve, row.path]
          : d.noResolve,
    },
  };
}

export function removeSet(spec: Spec, path: string): Partial<Spec> {
  const { distribution: d, policy: p } = spec;
  if (!d || !p || path === d.terminalSet || path === d.profile.ads) return {};
  const aliases = { ...d.aliases },
    addresses = { ...d.addresses };
  const combine = { ...d.combine };
  delete combine[aliases[path]];
  delete aliases[path];
  delete addresses[path];
  const omit = { ...d.profile.omit };
  const prior = d.dns.includes(path) ? path.slice(4) : path;
  if (trims(d, aliases, prior)) delete omit[prior];
  const keep = (k: string) => k !== path;
  return {
    sources: spec.sources
      .map((s) => ({
        ...s,
        items: s.items.filter((item) => item.path !== path),
      }))
      .filter((s) => used(s, d.extra, combine)),
    policy: {
      ...p,
      order: p.order.filter(keep),
      reject: p.reject.filter(keep),
      direct: p.direct.filter(keep),
    },
    distribution: {
      ...d,
      aliases,
      combine,
      addresses,
      profile: { ...d.profile, omit },
      dns: d.dns.filter(keep),
      noResolve: d.noResolve.filter(keep),
    },
  };
}

export function terminalRoute(spec: Spec, terminal: string): Partial<Spec> {
  const last = spec.distribution?.terminalSet;
  if (!last) return { terminal };
  return {
    terminal,
    sources: spec.sources.map((s) => ({
      ...s,
      items: s.items.map((x) =>
        x.path === last ? { ...x, target: terminal } : x,
      ),
    })),
  };
}

export function Dependencies({
  spec,
  modify,
}: {
  spec: Spec;
  modify?: (value: Partial<Spec>) => void;
}) {
  const d = spec.distribution;
  if (!d) return null;
  const profile = d.profile;
  return (
    <details>
      <summary>
        {t("例外与客户端依赖", "Exceptions and client dependencies")}
      </summary>
      <p>
        {profile.source} · {profile.revision}
      </p>
      <p>
        {t(
          "服务端从原始来源编译规则。同步所需来源后，在签发时选择授权订阅，或预先固定到方案。",
          "Hub builds the rules from native sources. Sync the sources and select an authorized subscription at issuance or bind one in advance.",
        )}
      </p>
      <p>
        {t(
          "客户端会访问 Cloudflare、Google、阿里 DNS、DNSPod 和 Cloudflare 测速地址。部署前请核对网络和隐私要求。",
          "Clients use Cloudflare, Google, AliDNS, DNSPod and Cloudflare probes. Review network and privacy needs before deployment.",
        )}
      </p>
      {d.terminalSet && (
        <p>
          {t(
            "此版本的小火箭变体包含放宽匹配的转换。末组与兜底共用出口，调整最终兜底会同步更新末组。",
            "Some Shadowrocket conversions broaden matches. The last set follows the final route.",
          )}
        </p>
      )}
      {(["guards", "exceptions", "bypass", "before"] as const).map((k) =>
        profile[k].map((r, i) => (
          <div className="rt-bar" key={k + i}>
            <code>{r.condition}</code>
            {modify && k !== "guards" ? (
              <select
                aria-label={
                  t("例外出口", "Exception target") + " " + r.condition
                }
                value={r.target}
                onChange={(e) =>
                  modify({
                    distribution: {
                      ...d,
                      profile: {
                        ...profile,
                        [k]: profile[k].map((x, j) =>
                          i === j ? { ...x, target: e.target.value } : x,
                        ),
                      },
                    },
                  })
                }
              >
                {targets(spec).map((id) => (
                  <option key={id} value={id}>
                    {nameOf(spec, id)}
                  </option>
                ))}
              </select>
            ) : (
              <span>{nameOf(spec, r.target)}</span>
            )}
          </div>
        )),
      )}
      {d.dns.map((s) => (
        <div key={s}>DNS · {s}</div>
      ))}
      {Object.entries(d.extra).map(([id, s]) => (
        <div key={id}>
          {id} · {typeof s === "string" ? s : "#" + s.sourceId + " · " + s.path}
        </div>
      ))}
    </details>
  );
}
