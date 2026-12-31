import {
  createContext,
  useContext,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { txt as t } from "../locale";
import { Dialog } from "../ui/controls";
import { Button } from "../ui/button";
import { lifetime } from "../client/session";
import type { Plan, Tab } from "./model";

type Position = { index: number; search: string; popped?: boolean };
type Fields = {
  tab?: Tab;
  plan?: string;
  view?: string;
  pg?: string;
  source?: string;
};
type Draft = { dirty: boolean; plan: number; fallback: number };
type Move = { run: () => void; focus: Element | null; traversal?: boolean };
function position(): Position {
  return {
    index: Number.isSafeInteger(history.state?.routingIndex)
      ? history.state.routingIndex
      : 0,
    search: location.search,
  };
}
function allowed(query: URLSearchParams) {
  const result = new URLSearchParams();
  for (const key of ["tab", "source", "subscription", "plan", "view", "pg"]) {
    const value = query.get(key);
    if (value && /^[a-zA-Z0-9_.-]{1,80}$/.test(value)) result.set(key, value);
  }
  return result;
}
export function page(query: URLSearchParams): Tab {
  const v = query.get("tab");
  return v === "plans" || v === "links" || v === "history" || v === "catalog"
    ? v
    : query.has("subscription")
      ? "links"
      : "plans";
}
function leaves(d: Draft | undefined, q: URLSearchParams) {
  if (!d?.dirty) return false;
  const id = q.get("plan") === "new" ? 0 : Number(q.get("plan")) || d.fallback;
  return page(q) !== "plans" || id !== d.plan;
}

function useLocation() {
  const [entry, setEntry] = useState(position);
  const here = useRef(entry);
  const draft = useRef<Draft | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const next = useRef<Move | undefined>(undefined);
  const leaving = useRef(false);
  const trigger = useRef<Element | null>(null);
  const previous = useRef<Element | null>(null);
  const returnTo = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!pending && returnTo.current) {
      const node = returnTo.current;
      returnTo.current = null;
      if (node instanceof HTMLElement && node.isConnected) {
        node.focus({ preventScroll: true });
        node.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    }
  }, [pending]);
  function ask(run: () => void) {
    if (next.current) return;
    next.current = {
      run,
      focus:
        trigger.current === document.activeElement
          ? previous.current
          : document.activeElement,
    };
    setPending(true);
  }
  function finish(discard: boolean) {
    const move = next.current;
    if (!move) return;
    next.current = undefined;
    setPending(false);
    if (discard) {
      move.run();
      return;
    }
    returnTo.current = move.focus;
    if (move.traversal) {
      const delta = here.current.index - position().index;
      if (delta) history.go(delta);
    }
  }
  function apply(p: Position) {
    here.current = p;
    setEntry(p);
  }
  function navigate(fields: Fields, replace = false) {
    const q = allowed(new URLSearchParams(here.current.search));
    for (const [key, v] of Object.entries(fields))
      if (v) q.set(key, v);
      else q.delete(key);
    const search = q.size ? "?" + q : "";
    if (search === here.current.search) return;
    const move = () => {
      const index = here.current.index + Number(!replace);
      history[replace ? "replaceState" : "pushState"](
        { routingIndex: index },
        "",
        "/routing" + search,
      );
      apply({ index, search });
    };
    if (!replace && leaves(draft.current, q)) ask(move);
    else move();
  }
  useLayoutEffect(() => {
    const scope = lifetime();
    if (!Number.isSafeInteger(history.state?.routingIndex))
      history.replaceState({ routingIndex: 0 }, "", location.href);
    const pop = () => {
      if (scope.aborted) return;
      const dest = position(),
        from = here.current;
      // The browser has already traversed. Keep the editor mounted until
      // the user decides. An immediate bounce can cause embedded browsers
      // to retry the original URL as a new document, losing the draft.
      if (
        dest.index !== from.index &&
        leaves(draft.current, new URLSearchParams(dest.search))
      ) {
        const focus = next.current
          ? next.current.focus
          : document.activeElement;
        next.current = {
          traversal: true,
          focus,
          run: () => apply({ ...dest, popped: true }),
        };
        setPending(true);
        return;
      }
      // A further Back/Forward can return to the editor before a choice.
      // Drop the stale destination and never replay an old confirmation.
      if (next.current) {
        returnTo.current = next.current.focus;
        next.current = undefined;
        setPending(false);
      }
      if (dest.index !== from.index || dest.search !== from.search)
        apply({ ...dest, popped: true });
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (!draft.current?.dirty || scope.aborted || leaving.current) return;
      e.preventDefault();
      e.returnValue = true;
    };
    const pointer = (e: PointerEvent) => {
      previous.current = document.activeElement;
      trigger.current = (e.target as Element).closest("a,button");
    };
    const link = (e: MouseEvent) => {
      if (
        scope.aborted ||
        !draft.current?.dirty ||
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      )
        return;
      const a = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (
        !a ||
        (a.target && a.target !== "_self") ||
        a.download ||
        a.origin !== location.origin
      )
        return;
      e.preventDefault();
      ask(() => {
        leaving.current = true;
        location.assign(a.href);
      });
    };
    const clear = () => {
      draft.current = undefined;
      next.current = undefined;
    };
    scope.addEventListener("abort", clear);
    window.addEventListener("popstate", pop);
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", link, true);
    document.addEventListener("pointerdown", pointer, true);
    return () => {
      scope.removeEventListener("abort", clear);
      window.removeEventListener("popstate", pop);
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", link, true);
      document.removeEventListener("pointerdown", pointer, true);
    };
  }, []);
  return {
    entry,
    query: new URLSearchParams(entry.search),
    navigate,
    reload: () => {
      const reload = () => {
        leaving.current = true;
        location.reload();
      };
      if (draft.current?.dirty) ask(reload);
      else reload();
    },
    draft,
    pending,
    traversing: next.current?.traversal,
    finish,
  };
}
const Context = createContext<ReturnType<typeof useLocation> | null>(null);
export function useHistoryNavigation() {
  const nav = useContext(Context);
  if (!nav) throw Error("Missing routing navigation");
  return nav;
}
export function HistoryNavigation({ children }: { children: ReactNode }) {
  const nav = useLocation();
  return (
    <Context.Provider value={nav}>
      {children}
      {nav.pending && (
        <Dialog
          title={t("有未保存更改", "Unsaved changes")}
          close={() => nav.finish(false)}
        >
          <section className="dialog rt-stack rt-leave">
            <h2>{t("有未保存更改", "Unsaved changes")}</h2>
            <p>
              {t(
                "更改仅留在本页，切换后会丢失。校验不会保存方案。",
                "Your changes are only on this page. Switching will discard them. Validation does not save your plan.",
              )}
            </p>
            {nav.traversing && (
              <p>
                {t(
                  "地址栏已指向目标页，继续编辑将返回当前地址。",
                  "The address bar shows the destination. Keep editing to restore the current address.",
                )}
              </p>
            )}
            <div className="rt-actions">
              <Button autoFocus onClick={() => nav.finish(false)}>
                {t("继续编辑", "Keep editing")}
              </Button>
              <Button variant="destructive" onClick={() => nav.finish(true)}>
                {t("放弃更改并切换", "Discard changes and switch")}
              </Button>
            </div>
          </section>
        </Dialog>
      )}
    </Context.Provider>
  );
}
export function usePlanLocation(
  plan: Plan,
  stored: Plan,
  dirty: boolean,
  fallback: number,
) {
  const { entry, query, navigate, draft } = useHistoryNavigation();
  const [ephemeral, local] = useState<string>();
  useLayoutEffect(() => {
    if (entry.popped) local(undefined);
  }, [entry]);
  const show = query.get("view") === "groups";
  const groups = plan.spec.proxyGroups;
  const active = ephemeral ?? query.get("pg") ?? "";
  const group = groups?.find((g) => g.id === active) ?? groups?.[0];
  const focus = group?.id || active;
  const savedGroup = stored.spec.proxyGroups?.find((g) => g.id === focus)?.name;
  const token = plan.id ? String(plan.id) : "new";
  useLayoutEffect(() => {
    draft.current = { dirty, plan: plan.id, fallback };
    return () => {
      draft.current = undefined;
    };
  }, [dirty, draft, plan.id, fallback]);
  useEffect(() => {
    document.title = [
      t("分流规则", "Proxy routing"),
      stored.name || t("新建方案", "New plan"),
      show
        ? t("策略组", "Policy groups")
        : t("来源组合与规则", "Sources & rules"),
      show && savedGroup,
      "Server Hub",
    ]
      .filter(Boolean)
      .join(" · ");
  }, [stored.name, show, savedGroup, entry]);
  function view(open: boolean) {
    if (open === show) return;
    navigate({
      plan: token,
      view: open ? "groups" : "",
      pg: stored.spec.proxyGroups?.some((g) => g.id === focus) ? focus : "",
    });
  }
  function pick(id: string) {
    if (id === focus && show) return;
    if (!id || !stored.spec.proxyGroups?.some((g) => g.id === id)) {
      if (!show) navigate({ plan: token, view: "groups", pg: "" });
      local(id);
    } else {
      local(undefined);
      navigate({ plan: token, view: "groups", pg: id });
    }
  }
  return { show, view, focus, pick, entry };
}
export function routingReturn(search: string) {
  const params = allowed(new URLSearchParams(search));
  return "/routing" + (params.size ? "?" + params : "");
}
