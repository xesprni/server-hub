import { useConfirmation } from "../ui/confirmation";
import { clock } from "../presentation/terms";
import type { ReactNode } from "react";
import { useRail } from "./useRail";
import {
  Layers3,
  LogOut,
  RefreshCw,
  PanelLeftOpen,
  PanelLeftClose,
  Menu,
  X,
} from "lucide-react";
import { phrase, txt } from "../locale";
import { Appearance } from "../appearance";

import type { useConsole } from "../hooks/useConsole";
import { severity, type Snapshot } from "../telemetry";
import { visibleDomains } from "./domains";
import { Commands } from "./Commands";

export function Logo() {
  return (
    <span className="brand-link">
      <span className="brand-mark">
        <Layers3 />
      </span>
      <span className="brand-text">
        <span className="brand-name">Server Hub</span>
        <span className="brand-sub block">
          {txt("多机监控与运维台", "Fleet Telemetry & Ops")}
        </span>
      </span>
    </span>
  );
}
export function Layout({
  state,
  children,
}: {
  state: ReturnType<typeof useConsole>;
  children: ReactNode;
}) {
  const {
    logout,

    page,
    title,
    selected,
    detail,
    last,
    busy,
    refresh,
    connected,
    rows,
  } = state;
  const { compact, mobile, phone, trigger, dismiss, toggle, close } = useRail();
  const confirm = useConfirmation();
  const expanded = phone ? mobile : !compact;
  const action = expanded
    ? txt("收起侧栏", "Collapse sidebar")
    : txt("展开侧栏", "Expand sidebar");
  const groups = visibleDomains(state.canOpen);
  const activeDomain = groups.find((d) =>
    d.entries.some((e) => e.tabs.some((t) => t.key === page)),
  );
  const section = activeDomain?.entries.find((e) =>
    e.tabs.some((t) => t.key === page),
  );
  const hosts = page === "monitor" ? (rows as Snapshot[]) : [];
  const count = hosts.filter(severity).length;
  const stream =
    state.feed.phase === "retry"
      ? txt("断线重连中", "Reconnecting")
      : connected
        ? txt("实时流正常", "Live stream")
        : txt("定时同步", "Snapshot");
  return (
    <div
      className={
        "app-shell" +
        (compact ? " is-rail-compact" : "") +
        (mobile ? " is-mobile-nav-open" : "")
      }
    >
      {confirm.dialog}
      <div className="rail-backdrop" onClick={close} />
      <aside
        className="nav-rail"
        id="nav-rail"
        aria-label={phrase("导航")}
        role={mobile ? "dialog" : undefined}
        aria-modal={mobile || undefined}
        inert={phone && !mobile}
      >
        <div className="brand-row">
          <a href="/" aria-label={txt("主页", "Home")}>
            <Logo />
          </a>
          {phone && (
            <button
              id="btn-mobile-drawer-close"
              ref={dismiss}
              className="btn btn-ghost btn-icon"
              aria-label={txt("关闭侧栏", "Close sidebar")}
              onClick={close}
            >
              <X />
            </button>
          )}
        </div>
        <div className="rail-scroll">
          {groups.map(({ name, core, entries }) => (
            <nav key={name} className="nav-section" aria-label={name}>
              <span className="nav-section-label">
                {name}
                {core && <em>{txt("核心", "Core")}</em>}
              </span>
              {entries.map(({ label, tabs, Icon }) => {
                const active =
                  !state.denied && tabs.some((t) => t.key === page);
                return (
                  <a
                    key={label}
                    title={label}
                    aria-label={label}
                    aria-current={active ? "page" : undefined}
                    className={"nav-item" + (active ? " is-active" : "")}
                    href={tabs[0].href}
                  >
                    <span className="nav-icon">
                      <Icon />
                    </span>
                    <span className="nav-label">{label}</span>
                    {tabs[0].key === "monitor" && !selected && count > 0 && (
                      <span className="nav-badge">{count}</span>
                    )}
                  </a>
                );
              })}
            </nav>
          ))}
        </div>
        <div className="nav-footer">
          <button
            className="nav-item"
            onClick={async () => {
              if (
                await confirm.ask(
                  txt("退出当前会话？", "Sign out of this session?"),
                )
              )
                logout();
            }}
            title={phrase("退出")}
          >
            <span className="nav-icon">
              <LogOut />
            </span>
            <span className="nav-label truncate">
              {state.me?.name} · {phrase("退出")}
            </span>
          </button>
        </div>
      </aside>
      <div className="main-col" inert={mobile}>
        <header className="topbar">
          <div className="topbar-left">
            <button
              id={phone ? "btn-mobile-menu" : "btn-topbar-rail-toggle"}
              ref={trigger}
              className="btn btn-ghost btn-icon rail-toggle"
              aria-label={action}
              title={action}
              aria-expanded={expanded}
              aria-controls="nav-rail"
              onClick={toggle}
            >
              {phone ? (
                <Menu />
              ) : compact ? (
                <PanelLeftOpen />
              ) : (
                <PanelLeftClose />
              )}
            </button>
            <nav className="breadcrumbs">
              {activeDomain && (
                <span className="crumb-domain">{activeDomain.name} / </span>
              )}
              {selected ? (
                <a className="crumb-btn" href={"/" + page}>
                  {title}
                </a>
              ) : (
                <span className="crumb-current">{section?.label ?? title}</span>
              )}
              {selected && (
                <>
                  /<span className="crumb-current">{detail}</span>
                </>
              )}
            </nav>
            {import.meta.env.VITE_DEMO === "1" && (
              <span className="demo-pill">
                {txt("隔离演示数据", "Local demo data")}
              </span>
            )}
          </div>
          <div className="topbar-right">
            <Commands domains={groups} />
            {page === "monitor" && !selected && (
              <span
                title={stream}
                className={
                  "stream-pill" +
                  (state.feed.phase === "retry"
                    ? " is-reconnecting"
                    : !connected
                      ? " is-idle"
                      : "")
                }
              >
                <span className="stream-dot" />
                <span className="stream-pill-text">{stream}</span>
              </span>
            )}
            <span className="updated-clock">
              {busy
                ? phrase("操作中…")
                : last
                  ? phrase("更新于 ") + clock(last)
                  : phrase("未同步")}
            </span>
            <Appearance />
            <button
              className="btn btn-ghost btn-sm btn-icon"
              aria-label={phrase("刷新")}
              onClick={refresh}
            >
              <RefreshCw />
            </button>
          </div>
        </header>

        <main className="workspace is-route-anim">
          {section &&
            !state.denied &&
            !selected &&
            section.tabs.length > 1 &&
            !(
              state.can("admin") &&
              state.canOpen("nodes") &&
              state.canOpen("subscriptions") &&
              ["nodes", "subscriptions"].includes(page)
            ) && (
              <nav className="context-tabs" aria-label={section.label}>
                {section.tabs.map((t) => (
                  <a
                    key={t.href}
                    href={t.href}
                    aria-current={
                      t.key === page &&
                      (state.view
                        ? t.href.endsWith("=" + state.view)
                        : !t.href.includes("?"))
                        ? "page"
                        : undefined
                    }
                  >
                    {t.label}
                  </a>
                ))}
              </nav>
            )}
          {children}
        </main>
      </div>
    </div>
  );
}
