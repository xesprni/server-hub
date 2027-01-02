import { useEffect, useRef, useState } from "react";
import { FileText, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { txt as t } from "../locale";
import { Button, ButtonLabel } from "../ui/button";
import { routing } from "./transport";
import { Badge, Panel } from "./Common";
import { n, errorText, issueText, type Source, type FileRow } from "./model";

export function Original({
  s,
  file,
  close,
}: {
  s: Source;
  file: Pick<FileRow, "path" | "name"> & Partial<FileRow>;
  close: () => void;
}) {
  const [offset, setOffset] = useState(0),
    [error, setError] = useState(""),
    [value, setValue] = useState<{
      lines: string[];
      next: number | null;
      sha256: string;
    }>();
  useEffect(() => {
    const c = new AbortController();
    setValue(undefined);
    setError("");
    routing
      .file(s, file.path, offset, c.signal)
      .then((x) => {
        if (!c.signal.aborted) setValue(x);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(errorText(e));
      });
    return () => c.abort();
  }, [offset, s.version, file.path]);
  return (
    <Panel title={file.name} close={close}>
      <span className="rt-mono">
        {s.origin.repo} · {s.summary.commit.slice(0, 12)}
      </span>
      <code>
        {s.origin.path === file.path
          ? file.path
          : s.origin.path + "/" + file.path}
      </code>
      {s.summary.referenceOnly && (
        <small>
          {t(
            "离线索引的摘要对应当前展示的内容。完整原文需同步后查看。",
            "The digest covers the displayed index entry. Sync to inspect the full source.",
          )}
        </small>
      )}
      <small>SHA-256 · {file.sha256 || value?.sha256}</small>
      {file.reason && <p className="rt-alert">{issueText(file.reason)}</p>}
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <pre>{value?.lines.join("\n") ?? t("读取原文…", "Loading file…")}</pre>
      )}
      <footer className="rt-footer">
        <Button
          variant="outline"
          disabled={!offset}
          onClick={() => setOffset(offset - 100)}
        >
          <ChevronLeft />
          {t("上一页", "Previous")}
        </Button>
        <strong>
          {offset + 1} – {offset + (value?.lines.length || 0)}
        </strong>
        <Button
          variant="outline"
          disabled={!value?.next}
          onClick={() => setOffset(value?.next ?? 0)}
        >
          {t("下一页", "Next")}
          <ChevronRight />
        </Button>
      </footer>
    </Panel>
  );
}

const kinds: Record<string, string> = {
  services: t("服务", "Service"),
  groups: t("聚合", "Collection"),
  variants: t("客户端变体", "Client variants"),
  geosite: t("域名", "Domains"),
  geoip: t("地址段", "IP ranges"),
  rules: t("规则", "Rules"),
};
export function Catalog({
  s,
  choose,
  dns = false,
}: {
  s: Source;
  choose?: (item: FileRow) => void;
  dns?: boolean;
}) {
  const [q, search] = useState(""),
    [kind, category] = useState(""),
    [client, filter] = useState(""),
    [availability, limit] = useState(""),
    [selected, inspect] = useState<FileRow>();
  const [rows, setRows] = useState<FileRow[]>([]),
    [total, count] = useState(0),
    [next, more] = useState<string | null>(null),
    [busy, working] = useState(false),
    [error, show] = useState("");
  const [top, scroll] = useState(0),
    [height, resize] = useState(480);
  const view = useRef<HTMLDivElement>(null),
    seq = useRef(0),
    requestRef = useRef<AbortController | null>(null);
  const [phone, mobile] = useState(window.innerWidth < 680);
  const stride = phone || choose ? 92 : 48;
  const fields =
    s.origin.adapter === "v2fly" && s.origin.compose
      ? ["services", "groups", "variants", "geoip"]
      : s.origin.adapter === "v2fly"
        ? ["services", "groups"]
        : s.origin.adapter === "meta"
          ? ["geosite", "geoip"]
          : s.origin.adapter === "cidr" || s.origin.adapter === "routeviews"
            ? ["geoip"]
            : ["rules"];
  useEffect(() => {
    const update = () => {
      mobile(window.innerWidth < 680);
      resize(view.current?.clientHeight ?? 480);
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  async function load(after: string) {
    requestRef.current?.abort();
    const ctrl = new AbortController();
    requestRef.current = ctrl;
    const generation = ++seq.current;
    working(true);
    show("");
    try {
      const result = await routing.catalog(
        s,
        {
          q,
          kind,
          client,
          availability,
          after,
          ...(choose ? { binding: dns ? "dns" : "route" } : {}),
        },
        ctrl.signal,
      );
      if (ctrl.signal.aborted || generation !== seq.current) return;
      setRows((old) => (after ? old.concat(result.items) : result.items));
      count(result.total);
      more(result.next);
    } catch (e) {
      if (!ctrl.signal.aborted) show(errorText(e));
    } finally {
      if (generation === seq.current) working(false);
    }
  }
  useEffect(() => {
    working(true);
    setRows([]);
    more(null);
    count(0);
    scroll(0);
    if (view.current) view.current.scrollTop = 0;
    const timer = window.setTimeout(() => void load(""), 220);
    return () => {
      clearTimeout(timer);
      seq.current++;
      requestRef.current?.abort();
    };
  }, [s.id, s.version, q, kind, client, availability, dns, !!choose]);
  const start = Math.max(0, Math.floor(top / stride) - 4),
    end = Math.min(rows.length, start + Math.ceil(height / stride) + 9);
  const counts = s.summary.counts;
  return (
    <div className={"rt-catalog rt-stack" + (choose ? " picker" : "")}>
      {!choose && (
        <div className="rt-bar rt-card rt-pad">
          <div className="rt-actions">
            <span>
              {t("集合", "Sets")} <b>{n(counts.files)}</b>
            </span>
            <span>
              {t("展开规则", "Expanded rules")} <b>{n(counts.rules)}</b>
            </span>
            <span>
              {t("包含关系", "Includes")} <b>{n(counts.includes)}</b>
            </span>
            <Badge tone="warn">
              {t("小火箭受限", "Limited for Shadowrocket")} {counts.limited}
            </Badge>
          </div>
          <small>
            {t(
              "不同集合间存在重复，方案合并时去重。",
              "Overlapping rules are deduplicated at composition.",
            )}
          </small>
        </div>
      )}
      <div className="rt-card">
        <div className="rt-actions rt-tools">
          <label className="rt-search">
            <Search size={15} />
            <input
              placeholder={t("检索集合与路径", "Find sets or paths")}
              aria-label={t("检索规则库", "Search library")}
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select
            aria-label={t("分类", "Category")}
            value={kind}
            onChange={(e) => category(e.target.value)}
          >
            <option value="">{t("全部分类", "All categories")}</option>
            {fields.map((k) => (
              <option value={k} key={k}>
                {kinds[k]}
              </option>
            ))}
          </select>
          <select
            aria-label={t("客户端", "Client")}
            value={client}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="">{t("全部客户端", "All clients")}</option>
            <option value="mihomo">Mihomo</option>
            <option value="shadowrocket">Shadowrocket</option>
          </select>
          <select
            aria-label={t("格式支持", "Compatibility")}
            value={availability}
            onChange={(e) => limit(e.target.value)}
          >
            <option value="">{t("全部状态", "All states")}</option>
            <option value="available">{t("两端可用", "Both clients")}</option>
            <option value="unavailable">
              {t("小火箭受限", "Limited for Shadowrocket")}
            </option>
          </select>
          <small>
            {busy
              ? t("加载中…", "Loading…")
              : n(rows.length) + " / " + n(total)}
          </small>
        </div>
        {error && <p role="alert">{error}</p>}
        {!phone && !choose && (
          <div className="rt-catrow rt-colhead">
            {[
              t("集合", "Set"),
              t("原生路径", "Native path"),
              t("类别", "Type"),
              t("条目", "Entries"),
              t("适用范围", "Compatibility"),
              t("操作", "Action"),
            ].map((h) => (
              <span key={h}>{h}</span>
            ))}
          </div>
        )}
        <div
          ref={view}
          tabIndex={0}
          className="rt-scroll"
          aria-busy={busy}
          onScroll={(e) => {
            const el = e.currentTarget;
            scroll(el.scrollTop);
            if (
              !busy &&
              next &&
              el.scrollTop + el.clientHeight >= rows.length * stride - 300
            )
              void load(next);
          }}
        >
          {!rows.length ? (
            <div className={"rt-empty" + (busy ? " rt-loading" : "")}>
              {busy
                ? t("正在读取来源…", "Reading source…")
                : t("没有匹配的集合", "No matching sets")}
            </div>
          ) : (
            <div style={{ height: rows.length * stride, position: "relative" }}>
              {rows.slice(start, end).map((row, j) => (
                <div
                  className="rt-catrow"
                  key={row.path}
                  style={{
                    position: "absolute",
                    top: (start + j) * stride,
                    height: stride,
                    width: "100%",
                  }}
                >
                  <b title={row.name}>{row.name}</b>
                  <code title={row.path}>{row.path}</code>
                  <span>{kinds[row.kind]}</span>
                  <span>{n(row.entries)}</span>
                  <span>
                    <Badge tone={row.reason ? "warn" : "good"}>
                      {row.format === "reference"
                        ? t("待同步", "Sync first")
                        : row.reason
                          ? t("正则待适配", "Regex review")
                          : t("两端可用", "Both clients")}
                    </Badge>
                  </span>
                  <Button
                    variant="outline"
                    disabled={!!choose && row.format === "reference"}
                    onClick={() => (choose ? choose(row) : inspect(row))}
                  >
                    <FileText />
                    {choose
                      ? row.format === "reference"
                        ? t("需同步", "Sync first")
                        : t("选择", "Select")
                      : row.format === "reference"
                        ? t("索引", "Index")
                        : t("原文", "Inspect")}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
        {next && (
          <button
            className="rt-more"
            disabled={busy}
            onClick={() => load(next)}
          >
            <ButtonLabel
              active={busy}
              idle={t("继续加载", "Load more")}
              alternate={t("加载中…", "Loading…")}
            />
          </button>
        )}
      </div>
      {selected && (
        <Original s={s} file={selected} close={() => inspect(undefined)} />
      )}
    </div>
  );
}
