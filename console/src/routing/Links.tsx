import { useState, useEffect, useRef } from "react";
import {
  Copy,
  RefreshCw,
  Power,
  SquareArrowOutUpRight,
  Link2,
} from "lucide-react";
import { Button, ButtonLabel } from "../ui/button";
import { Status, summary } from "./Status";
import { useConfirmation } from "../ui/confirmation";
import { txt as t } from "../locale";
import {
  when,
  errorText,
  clientName,
  formatName,
  type Preview,
  type Share,
  type Store,
} from "./model";
import { Badge, Review, Panel, useWork } from "./Common";
import { routing } from "./transport";

const isolation = t(
  "专用链接与纯节点链接、节点凭据相互独立。",
  "The dedicated link is separate from the node subscription and credentials.",
);
export function Reveal({ url, close }: { url: string; close: () => void }) {
  const [notice, set] = useState("");
  return (
    <Panel
      drawer={false}
      title={t("请立即保存链接", "Save the link now")}
      close={close}
    >
      <p>
        {t(
          "关闭后将无法再次查看。请妥善保管，勿分享截图。",
          "This link will not be shown after you close this dialog. Keep it private.",
        )}
      </p>
      <input
        className="rt-secret"
        type="password"
        readOnly
        value={url}
        aria-label={t("一次性下发地址", "One-time download URL")}
        onFocus={(e) => e.target.select()}
      />
      <Button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            set(t("已复制", "Copied"));
          } catch {
            set(
              t(
                "剪贴板不可用，请选中地址手动复制。",
                "Clipboard unavailable. Select the address to copy it.",
              ),
            );
          }
        }}
      >
        <Copy />
        {t("复制完整链接", "Copy full link")}
      </Button>
      <small role="status">{notice}</small>
      <p>{isolation}</p>
      <Button variant="outline" data-dismiss>
        {t("已妥善保存", "Done")}
      </Button>
    </Panel>
  );
}

export function Issue({
  store,
  initial,
  sub,
  close,
  reveal,
}: {
  store: Store;
  initial?: number;
  sub?: number;
  close: () => void;
  reveal: (url: string) => void;
}) {
  const [id, select] = useState(
      initial ||
        store.plans.find(
          (p) =>
            p.enabled &&
            (!sub ||
              !p.spec.proxyGroups ||
              p.health?.selectSubscription ||
              p.spec.groupSubscription === sub),
        )?.id ||
        store.plans.find((p) => p.enabled)?.id,
    ),
    [kind, choose] = useState(sub && store.sources.merged ? "merged" : "rules");
  const plan = store.plans.find((p) => p.id === id),
    mi = plan?.spec.client === "mihomo";
  const [name, setName] = useState(""),
    [expires, until] = useState(""),
    [format, setFormat] = useState(mi ? "classical" : "list");
  const [subscription, pick] = useState(sub || 0),
    [options, setOptions] =
      useState<Awaited<ReturnType<typeof routing.eligible>>>(),
    [problem, fail] = useState("");
  const [preview, check] = useState<Preview>(),
    { busy, notice, run } = useWork(),
    { ask, dialog } = useConfirmation();
  const merged = kind === "merged";
  const evidence =
    store.sources.items
      .map((s) => [s.id, s.revision, s.version, s.enabled].join(":"))
      .join("|") +
    ":" +
    JSON.stringify([
      plan?.id,
      plan?.revision,
      store.epoch,
      name,
      format,
      kind,
      subscription,
      expires,
    ]);
  const current = useRef(evidence);
  current.current = evidence;
  useEffect(() => check(undefined), [evidence]);
  useEffect(() => {
    if (plan?.spec.distribution) choose("merged");
    else if (plan?.spec.moduleExceptions) {
      choose("rules");
      setFormat("module");
    }
  }, [plan?.id, plan?.revision]);

  useEffect(() => {
    const c = new AbortController();
    setOptions(undefined);
    fail("");
    if (merged && plan && store.sources.merged) {
      if (plan.spec.proxyGroups && !plan.health?.selectSubscription)
        pick(sub || plan.spec.groupSubscription || 0);
      if (plan.health?.selectSubscription && sub) pick(sub);
      routing
        .eligible(plan.group, c.signal)
        .then((items) => {
          if (!c.signal.aborted) setOptions(items);
        })
        .catch((e) => {
          if (!c.signal.aborted) fail(errorText(e));
        });
    }
    return () => c.abort();
  }, [
    id,
    merged,
    plan?.group,
    plan?.spec.groupSubscription,
    plan?.health?.selectSubscription,
    store.epoch,
    sub,
    store.sources.merged,
  ]);
  const output = merged ? (mi ? "yaml" : "conf") : format;
  const payload = {
    name: name.trim(),
    plan: id,
    kind,
    subscription: merged ? subscription : null,
    format: output,
    expires: expires ? Math.floor(new Date(expires).getTime() / 1000) : 0,
  };
  const available = !!options?.some((x) => x.id === subscription);
  const mismatch = !!(
    merged &&
    plan?.spec.proxyGroups &&
    !plan.health?.selectSubscription &&
    subscription !== plan.spec.groupSubscription
  );
  const compatible =
    !!plan?.enabled &&
    !plan.conflicts.length &&
    plan.health?.state !== "blocked" &&
    !!plan.health?.formats.includes(output) &&
    (!merged || (store.sources.merged && available && !mismatch));
  const title = t("生成下发链接", "Create a link");
  return (
    <Panel title={title} close={close}>
      {dialog}
      <fieldset
        className="rt-stack"
        disabled={busy}
        onChange={() => check(undefined)}
      >
        <label>
          {t("链接名称", "Link name")}
          <input
            value={name}
            placeholder={t("例如：工作设备", "e.g. Work device")}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {t("规则方案", "Plan")}
          <select
            value={id || ""}
            onChange={(e) => {
              const value = +e.target.value;
              select(value);
              setFormat(
                store.plans.find((p) => p.id === value)?.spec.client ===
                  "mihomo"
                  ? "classical"
                  : "list",
              );
              pick(sub || 0);
            }}
          >
            {store.plans.map((p) => (
              <option value={p.id} disabled={!p.enabled} key={p.id}>
                {p.name} · {p.group}
              </option>
            ))}
          </select>
        </label>
        <Status health={plan?.health} detail />
        <div className="rt-segment">
          {[
            ["rules", t("仅规则", "Rules only")],
            ["merged", t("节点 + 规则", "Nodes + rules")],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={k === kind}
              disabled={
                k === "merged"
                  ? !store.sources.merged ||
                    !plan?.health?.formats.includes(mi ? "yaml" : "conf")
                  : !!plan?.health?.mergedOnly
              }
              onClick={() => {
                choose(k);
                check(undefined);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {merged ? (
          <>
            <label>
              {t("授权订阅", "Authorized subscription")}
              <select
                disabled={
                  !!plan?.spec.proxyGroups && !plan.health?.selectSubscription
                }
                value={subscription}
                onChange={(e) => pick(+e.target.value)}
              >
                <option value={0}>
                  {t("请选择订阅", "Choose subscription")}
                </option>
                {options?.map((o) => (
                  <option key={o.id} value={o.id}>
                    #{o.id} · {o.name} · {o.nodes} {t("个节点", "nodes")}
                  </option>
                ))}
              </select>
            </label>
            {mismatch && (
              <p role="alert">
                {t(
                  "方案绑定了其他订阅，请更换方案或取消预选。",
                  "This plan uses another subscription. Change plans or clear the preselection.",
                )}
              </p>
            )}
            {problem && <p role="alert">{problem}</p>}
            {options && (!options.length || (!!subscription && !available)) && (
              <div className="rt-alert">
                {t(
                  "没有可用节点，或授权已失效。",
                  "No eligible nodes or access has expired.",
                )}{" "}
                <button
                  onClick={() => {
                    choose("rules");
                    check(undefined);
                  }}
                >
                  {t("改为仅规则", "Switch to rules only")}
                </button>{" "}
                {store.canOpenSubscriptions && store.sources.merged && (
                  <a href="/subscriptions">
                    {t("管理订阅", "Manage subscriptions")}
                  </a>
                )}
              </div>
            )}
            <strong>{formatName(output)}</strong>
          </>
        ) : (
          <>
            <small>
              {t(
                "独立规则集无需节点，也不包含节点与出口设置。",
                "Independent matching rules need no nodes or proxy settings.",
              )}
            </small>
            <label>
              {t("输出格式", "Format")}
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                {(mi ? ["classical", "domain"] : ["list", "module"]).map(
                  (k) => (
                    <option
                      key={k}
                      value={k}
                      disabled={!plan?.health?.formats.includes(k)}
                    >
                      {formatName(k)}
                    </option>
                  ),
                )}
              </select>
            </label>
            <small>
              {format === "domain"
                ? t(
                    "限精确或后缀域名，仅供 DNS 使用。",
                    "Only exact and suffix domains for DNS.",
                  )
                : format === "module"
                  ? t(
                      "仅适用于全部目标均为拒绝的广告方案。",
                      "Only for ad plans that reject every match.",
                    )
                  : t(
                      "作为规则集引用，不是完整配置。",
                      "Reference this rule set from a client configuration.",
                    )}
            </small>
          </>
        )}
        <label>
          {t("失效时间（留空不限）", "Expiry (optional)")}
          <input
            type="datetime-local"
            value={expires}
            onChange={(e) => until(e.target.value)}
          />
        </label>
      </fieldset>
      <small>
        {isolation}{" "}
        {t(
          "请在目标设备上核验导入方式。",
          "Check import support on the target device.",
        )}
      </small>
      {notice}
      {!merged && plan?.spec.policy && (
        <p className="rt-alert">
          {plan.spec.terminalCoverage
            ? t(
                "终结覆盖生效时只可签发合并配置。",
                "Active final coverage requires a merged configuration.",
              )
            : t(
                "独立规则不含选择性 QUIC、优先出口和兜底。",
                "Standalone rules omit QUIC branches, priority targets and final routes.",
              )}
        </p>
      )}
      {preview && <Review value={preview} />}
      <footer className="rt-footer">
        <Button
          variant="outline"
          disabled={!compatible || busy || !name.trim()}
          onClick={() =>
            run(async () => {
              const stamp = current.current;
              check(undefined);
              const result = await routing.preview(payload);
              if (stamp === current.current) check(result);
            })
          }
        >
          {t("校验并脱敏预览", "Validate and preview")}
        </Button>
        <Button
          disabled={busy || !name.trim() || !compatible || !preview?.valid}
          onClick={() =>
            run(async () => {
              const stamp = current.current;
              if (
                !plan ||
                !preview ||
                !(await ask(
                  identity(plan.name, preview.revision, name) +
                    "\n" +
                    t("确认签发此专用链接？", "Issue this dedicated link?") +
                    "\n" +
                    isolation +
                    "\n" +
                    summary(preview.health),
                ))
              )
                return;
              if (stamp !== current.current) return;
              reveal(
                await routing.issue({
                  ...payload,
                  name,
                  planRevision: preview.revision,
                  versions: preview.versions,
                  review: preview.deliveryProof,
                  groupProof: preview.groupProof,
                }),
              );
              store.reload();
              close();
            })
          }
        >
          <Link2 />
          {t("确认签发", "Issue link")}
        </Button>
      </footer>
    </Panel>
  );
}

function identity(plan: string, revision: number, name: string) {
  return (
    t("方案 ", "Plan ") +
    plan +
    " · " +
    t("修订 ", "Rev. ") +
    revision +
    " · " +
    t("链接 ", "Link ") +
    name.trim()
  );
}
export function Links({
  store,
  issue,
  reveal,
}: {
  store: Store;
  issue: () => void;
  reveal: (url: string) => void;
}) {
  const { dialog, ask } = useConfirmation(),
    { run, busy, notice } = useWork();
  const version = useRef(store.epoch);
  version.current = store.epoch;
  const states: Record<string, string> = {
    active: t("生效中", "Active"),
    disabled: t("已停用", "Disabled"),
    expired: t("已过期", "Expired"),
    unavailable: t("暂无授权节点", "No eligible nodes"),
    revoked: t("已撤权", "Access revoked"),
    restricted: t("无权核验成员", "Member access required"),
    conflict: t("方案或来源受限", "Plan or source unavailable"),
  };
  function change(l: Share, rotate: boolean) {
    return run(async () => {
      const before = version.current;
      const message = rotate
        ? t(
            "轮换会立即作废原专用链接和它的资源引用。",
            "Rotation immediately revokes this link and its provider URLs.",
          )
        : l.enabled
          ? t(
              "停用后将无法下载相关内容。",
              "Disable this link and its provider files?",
            )
          : t("重新启用该链接？", "Enable this link again?");
      const p =
        rotate || !l.enabled
          ? await routing.preview({
              name: l.name,
              expires: l.expires,
              linkId: l.id,
              linkRevision: l.revision,
              plan: l.plan,
              kind: l.kind,
              format: l.format,
              subscription: l.subscription,
            })
          : undefined;
      if (p && !p.valid) throw Error();
      const target = store.plans.find((x) => x.id === l.plan);
      if (!target || (p && target.revision !== p.revision)) throw Error();
      if (
        !(await ask(
          identity(target.name, target.revision, l.name) +
            "\n" +
            message +
            "\n" +
            isolation +
            "\n" +
            summary(p?.health ?? l.health),
        ))
      )
        return;
      if (before !== version.current)
        throw Object.assign(Error(), { status: 409 });
      if (rotate && p) reveal(await routing.rotate(l, p));
      else await routing.toggle(l, p);
      store.reload();
    });
  }
  return (
    <>
      {dialog}
      {notice}
      <div className="rt-card rt-pad rt-stack">
        <div className="rt-bar">
          <h2>{t("专用下发链接", "Dedicated links")}</h2>
          {store.canOpenSubscriptions && store.sources.merged && (
            <a href="/subscriptions">
              {t("仅节点订阅", "Nodes only")}{" "}
              <SquareArrowOutUpRight size={13} />
            </a>
          )}
        </div>
        <p>
          {isolation}{" "}
          {t(
            "只有创建或轮换时才能复制地址。",
            "Copy the address at creation or rotation only.",
          )}
        </p>
        {store.links.map((l) => (
          <div key={l.id} className="rt-share">
            <div>
              <strong>{l.name}</strong>
              <small>
                {store.plans.find((p) => p.id === l.plan)?.name} · {l.group}
              </small>
              <small>
                {store.plans
                  .find((p) => p.id === l.plan)
                  ?.spec.sources.map((x) =>
                    store.sources.items.find((s) => s.id === x.id),
                  )
                  .map((s) =>
                    s
                      ? s.name + " @" + s.summary.commit.slice(0, 8)
                      : t("来源受限", "Unavailable"),
                  )
                  .join(" · ")}
              </small>
            </div>
            <div>
              <b>
                {l.kind === "rules"
                  ? t("仅规则", "Rules only")
                  : t("节点与规则", "Nodes + rules")}
              </b>
              <small>
                {clientName(l.client)} · {formatName(l.format)}
              </small>
            </div>
            <div>
              <Status health={l.health} />
              <Badge
                tone={
                  l.state === "active"
                    ? l.health?.state === "ready"
                      ? "good"
                      : ""
                    : "warn"
                }
              >
                {states[l.state]}
              </Badge>
              <small>
                {l.expires ? when(l.expires) : t("长期有效", "No expiry")}
              </small>
            </div>
            {l.canEdit && (
              <div className="rt-actions">
                <Button
                  variant="outline"
                  disabled={
                    busy ||
                    !l.enabled ||
                    l.health?.state === "blocked" ||
                    !l.health?.formats.includes(l.format)
                  }
                  onClick={() => change(l, true)}
                >
                  <RefreshCw />
                  {t("轮换", "Rotate")}
                </Button>
                <Button
                  variant="outline"
                  disabled={
                    busy || (!l.enabled && l.health?.state === "blocked")
                  }
                  onClick={() => change(l, false)}
                >
                  <Power />
                  <ButtonLabel
                    active={l.enabled}
                    idle={t("启用", "Enable")}
                    alternate={t("停用", "Disable")}
                  />
                </Button>
              </div>
            )}
          </div>
        ))}
        {!store.links.length && (
          <div className="rt-empty">
            <p>{t("还没有下发链接", "No links yet")}</p>
            {store.sources.write && (
              <Button disabled={!store.plans.length} onClick={issue}>
                {t("生成链接", "Create link")}
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
