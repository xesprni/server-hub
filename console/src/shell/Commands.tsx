import { Search } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { Dialog } from "../ui/controls";
import { txt } from "../locale";
import type { visibleDomains } from "./domains";

export function Commands({
  domains,
}: {
  domains: ReturnType<typeof visibleDomains>;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [index, select] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const label = txt("快捷命令", "Quick commands");
  const items = domains
    .flatMap((d) =>
      d.entries.flatMap((e) =>
        e.tabs.map((t) => ({
          ...t,
          Icon: e.Icon,
          section: e.label,
          domain: d.name,
        })),
      ),
    )
    .filter((t) =>
      [t.label, t.section, t.domain, t.href]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  function begin() {
    setQuery("");
    select(0);
    setOpen(true);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open],.is-mobile-nav-open")
      ) {
        e.preventDefault();
        begin();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <>
      <button
        type="button"
        className="command-trigger"
        aria-label={label}
        aria-keyshortcuts="Meta+k Control+k"
        onClick={begin}
      >
        <Search size={15} />
        <span>{txt("快速跳转…", "Go to…")}</span>
        <kbd>⌘ K</kbd>
      </button>
      {open && (
        <Dialog title={label} close={() => setOpen(false)}>
          <section className="dialog commands">
            <input
              type="search"
              className="input"
              aria-label={label}
              placeholder={txt("搜索菜单或路径", "Find pages or paths")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                select(0);
              }}
              onKeyDown={(e) => {
                if (!items.length || e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  (list.current?.children[index] as HTMLAnchorElement)?.click();
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  select(
                    (index + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
                      items.length,
                  );
                }
              }}
            />
            <div ref={list}>
              {items.map(({ Icon, href, section, label }, i) => (
                <a
                  key={href}
                  className={i === index ? "highlight" : ""}
                  href={href}
                >
                  <Icon size={15} />
                  {label}
                  <small>{section}</small>
                </a>
              ))}
            </div>
            {!items.length && (
              <p>{txt("没有匹配的入口", "No matching pages")}</p>
            )}
          </section>
        </Dialog>
      )}
    </>
  );
}
