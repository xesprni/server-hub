import { base, request } from "../api";
import type {
  Origin,
  Source,
  Sources,
  Plan,
  Share,
  Preview,
  EventRow,
  FileRow,
} from "./model";
type Body = Record<string, unknown>;
const read = <T>(path: string, signal?: AbortSignal) =>
  request<T>("/routing/" + path, undefined, "GET", undefined, signal);
const write = <T>(path: string, body: Body, patch = false) =>
  request<T>("/routing/" + path, body, patch ? "PATCH" : "POST");
export const routing = {
  import: (
    group: string,
    pack: unknown,
    expected: string,
    bindings: number[],
  ) =>
    write<Plan["spec"]>("import", {
      group,
      package: pack,
      expected,
      bindings,
      confirmed: true,
    }),
  sources: (signal?: AbortSignal) => read<Sources>("sources", signal),
  plans: (signal?: AbortSignal) => read<Plan[]>("plans", signal),
  deactivatePlan: (p: Plan) =>
    write<Pick<Plan, "id" | "enabled" | "revision">>(
      "plans/" + p.id,
      { revision: p.revision, enabled: false },
      true,
    ),
  deletePlan: (p: Plan) =>
    write("plans/" + p.id + "/delete", {
      revision: p.revision,
      name: p.name,
      confirmed: true,
    }),
  links: (signal?: AbortSignal) => read<Share[]>("links", signal),
  validate: (
    name: string,
    group: string,
    origin: Origin,
    intervalHours: number,
  ) =>
    write<{ id: number }>("sources/validate", {
      name,
      group,
      origin,
      intervalHours,
    }),
  validation: (id: number, signal?: AbortSignal) =>
    read<Source>("validation/" + id, signal),
  add: (validation: number) => write<Source>("sources", { validation }),
  impact: (id: number, revision?: number) =>
    write<{
      revision: number;
      plans: (Plan & { activeLinks: number })[];
      links: Share[];
      restricted: boolean;
      proof: string;
    }>("sources/" + id + "/impact", { revision }),
  sync: (id: number) => write("sources/" + id + "/sync", {}),
  change: (s: Source, proof: string, body: Body, op = "") =>
    write(
      "sources/" + s.id + op,
      { revision: s.revision, confirmed: true, proof, ...body },
      !op,
    ),
  catalog: (s: Source, filter: Record<string, string>, signal: AbortSignal) =>
    read<{ items: FileRow[]; next: string | null; total: number }>(
      "catalog?" +
        new URLSearchParams({
          source_id: String(s.id),
          version: s.version,
          ...filter,
        }),
      signal,
    ),
  file: (s: Source, path: string, after: number, signal: AbortSignal) =>
    read<{ lines: string[]; next: number | null; sha256: string }>(
      "files?" +
        new URLSearchParams({
          source_id: String(s.id),
          path,
          version: s.version,
          after: String(after),
        }),
      signal,
    ),
  history: (s: Source, signal: AbortSignal, before?: number) =>
    read<EventRow[]>(
      "sources/" + s.id + "/history" + (before ? "?before=" + before : ""),
      signal,
    ),
  diff: (s: Source, event: EventRow, signal: AbortSignal) =>
    read<{
      added: string[];
      removed: string[];
      modified: string[];
      renamed: { from: string; to: string }[];
    }>(
      "sources/" +
        s.id +
        "/diff?" +
        new URLSearchParams({ version: event.version, prior: event.prior }),
      signal,
    ),
  save: (
    p: Plan,
    versions: unknown[],
    groupProof?: string,
    confirmDirect = false,
  ) =>
    write<Plan>(
      p.id ? "plans/" + p.id : "plans",
      { ...p, versions, groupProof, confirmDirect },
      !!p.id,
    ),
  preview: (body: Body, signal?: AbortSignal) =>
    request<Preview>("/routing/preview", body, "POST", undefined, signal),
  capabilities: (client: string, signal: AbortSignal) =>
    read<import("./groups/schema").Caps>(
      "definitions?client=" + client,
      signal,
    ),
  choices: (group: string, subscription: number, signal: AbortSignal) =>
    read<{ options: import("./groups/schema").NodeOption[] }[]>(
      "eligible?" +
        new URLSearchParams({ group, subscription: String(subscription) }),
      signal,
    ),
  eligible: (group: string, signal: AbortSignal) =>
    read<{ id: number; name: string; nodes: number; expires: number }[]>(
      "eligible?group=" + encodeURIComponent(group),
      signal,
    ),
  issue: async (body: Body) =>
    base +
    (await write<{ link: string }>("links", { ...body, confirmed: true })).link,
  rotate: async (item: Share, p: Preview) =>
    base +
    (
      await write<{ link: string }>("links/" + item.id + "/rotate", {
        revision: item.revision,
        planRevision: p.revision,
        versions: p.versions,
        review: p.deliveryProof,
        groupProof: p.groupProof,
        confirmed: true,
      })
    ).link,
  toggle: (item: Share, p?: Preview) =>
    write(
      "links/" + item.id,
      {
        revision: item.revision,
        confirmed: true,
        enabled: !item.enabled,
        versions: p?.versions,
        review: p?.deliveryProof,
        groupProof: p?.groupProof,
        planRevision: p?.revision,
      },
      true,
    ),
};
