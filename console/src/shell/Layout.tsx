import { clock } from "../presentation/terms";
import type { ReactNode } from "react";
import { useRail } from "./useRail";
import {
  Layers3,
  LogOut,
  Moon,
  Sun,
  RefreshCw,
  PanelLeftOpen,
  PanelLeftClose,
  ChartNoAxesCombined,
  Menu,
  X,
} from "lucide-react";
import { english, phrase, txt } from "../locale";
import { Appearance, Palette } from "../appearance";
import { useAppearance, setPreference } from "../hooks/useAppearance";
import type { useConsole } from "../hooks/useConsole";
import { severity, type Snapshot } from "../telemetry";
const groups = [
  ["monitor", "hosts", "upgrades"],
  ["alerts", "notifications", "billing", "quota-events", "traffic"],
  [
    "releases",
    "artifacts",
    "release-policies",
    "nodes",
    "machines",
    "subscriptions",
    "routing",
    "routing/sources",
  ],
  ["display-grants", "roles", "grants", "audit-events"],
];
const names = english
  ? ["Monitoring & Ops", "Governance", "Delivery & nodes", "Administration"]
  : ["监控与运维", "治理与配置", "发布与节点", "管理与审计"];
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
    pages,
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
  const expanded = phone ? mobile : !compact;
  const action = expanded
    ? txt("收起侧栏", "Collapse sidebar")
    : txt("展开侧栏", "Expand sidebar");
  const { dark } = useAppearance();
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
      <div className="rail-backdrop" onClick={close} />
      <aside
        className="nav-rail"
        id="nav-rail"
        aria-label={phrase("导航")}
        role={mobile ? "dialog" : undefined}
        aria-modal={mobile || undefined}
        inert={phone && !mobile}
        onKeyDown={(e) => {
          if (
            mobile &&
            e.key === "Escape" &&
            !document.querySelector("dialog[open]")
          ) {
            e.preventDefault();
            close();
          }
        }}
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
          {groups.map((ids, i) => {
            const entries = pages.filter(([k]) => ids.includes(k));
            if (!entries.length) return null;
            return (
              <nav className="nav-section" key={names[i]} aria-label={names[i]}>
                <span className="nav-section-label">{names[i]}</span>
                {entries.map(([k, label, , Icon]) => {
                  const active = k === page && !(selected && k === "monitor");
                  return (
                    <div key={k}>
                      <a
                        title={label}
                        aria-label={label}
                        className={"nav-item" + (active ? " is-active" : "")}
                        aria-current={active ? "page" : undefined}
                        href={"/" + k}
                      >
                        <span className="nav-icon">
                          <Icon />
                        </span>
                        <span className="nav-label">{label}</span>
                        {k === "monitor" && count > 0 && (
                          <span className="nav-badge">{count}</span>
                        )}
                      </a>
                      {k === "monitor" && selected && page === "monitor" && (
                        <a
                          className="nav-item is-active"
                          href={"/monitor/" + detail}
                          title={detail}
                          aria-current="page"
                        >
                          <span className="nav-icon">
                            <ChartNoAxesCombined />
                          </span>
                          <span className="nav-label truncate">
                            {detail} {phrase("详情")}
                          </span>
                        </a>
                      )}
                    </div>
                  );
                })}
              </nav>
            );
          })}
        </div>
        <div className="nav-footer">
          <Palette />
          <Appearance rail />
          <button className="nav-item" onClick={logout} title={phrase("退出")}>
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
              {selected ? (
                <a className="crumb-btn" href={"/" + page}>
                  {title}
                </a>
              ) : (
                <span className="crumb-current">{title}</span>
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
            {page === "monitor" && (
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
            <button
              className="btn btn-ghost btn-sm mono"
              aria-label={txt("切换语言", "Switch language")}
              onClick={() => setPreference("language", english ? "zh" : "en")}
            >
              {english ? "中文" : "EN"}
            </button>
            <button
              className="btn btn-ghost btn-sm btn-icon"
              aria-label={txt("切换明暗", "Toggle theme")}
              onClick={() => setPreference("mode", dark ? "light" : "dark")}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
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
        <main className="workspace is-route-anim">{children}</main>
      </div>
    </div>
  );
}
