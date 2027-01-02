import type { Layout } from "../groups/schema";
import type { Plan, Spec, Store } from "../model";
export type Conflict = {
  kind: string;
  id: string;
  earlier?: string;
  suggested_fix: string;
};
export type Diff = {
  policyError?: string;
  policyStamp?: string;
  digest: string;
  changes: {
    field: string;
    change?: string;
    name?: string;
    from?: number;
    to?: number;
    before?: string | boolean;
    after?: string | boolean;
    attributes?: string[];
  }[];
  conflicts: Conflict[];
  previous_conflicts: number;
  versions: unknown[];
  health: { state: string };
  preview: string;
  client: string;
  groupProof?: string;
  resolution?: Layout;
  sets?: { name: string; path: string; count: number }[];
  effective: number;
};
export type Timeline = {
  draft?: { body: Plan; revision: number; editor: string; updated_at?: string };
  versions: {
    revision: number;
    name: string;
    editor: string;
    published_at?: string;
    groups: number;
    rules: number;
  }[];
};
export type Patch = (p: Partial<Spec>) => void;
export type Tab = "groups" | "rules" | "sources" | "publish";
export type Zone = { plan: Plan; patch: Patch; diff?: Diff; store: Store };
export const path = (id: number) => "routing/plans/" + id + "/";
export function move<T>(list: T[], from: number, to: number) {
  const out = list.slice();
  if (from < 0 || to < 0 || from >= out.length || to >= out.length) return list;
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}
export const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export const isRegion = (id: string) =>
  /^(?:TW|JP|SG|US|HK|KR|Other|All)(?:Fallback)?$/.test(id);
