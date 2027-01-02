import { useAccess } from "../shell/Access";
import { useState } from "react";
import { txt as t } from "../locale";
import { Button } from "../ui/button";
import { Panel, Badge } from "./Common";
import { routing } from "./transport";
import type { Source } from "./model";
type Impact = {
  s: Source;
  title: string;
  op: string;
  body: Record<string, unknown>;
  affected: Awaited<ReturnType<typeof routing.impact>>;
  done: (choice: boolean) => void;
};
function Confirmation({
  prompt,
  close,
}: {
  prompt: Impact;
  close: (ok: boolean) => void;
}) {
  const { canOpen } = useAccess();
  const [typed, enter] = useState("");
  const { s, op, title, affected, body } = prompt;
  const removing = op === "/delete";
  const blocked =
    removing && (affected.restricted || affected.plans.length > 0);
  const text = blocked ? t("暂时不能删除", "Source still in use") : title;
  const note = blocked
    ? t(
        "先调整引用此来源的方案。不会自动移除来源或删除链接。",
        "Update the linked plans first. No references or links will be removed automatically.",
      )
    : removing
      ? t(
          "此来源没有关联方案。删除后将不能再选择。",
          "This source is unused. It will no longer be selectable.",
        )
      : body.enabled === false
        ? t(
            "停用会阻断关联方案、专用链接和引用文件。配置将保留。",
            "Disabling blocks associated plans, links and provider files. Settings will be retained.",
          )
        : op === "/rollback"
          ? t(
              "将保留本地覆盖并暂停定时同步。请复核版本差异。",
              "Local overrides are retained. Automatic checks pause until re-enabled.",
            )
          : body.intervalHours === 0
            ? t(
                "只暂停自动检查。现有版本仍可下载。",
                "Only automatic checks stop. The active revision remains available.",
              )
            : t(
                "变更后会重新核对关联方案的来源和权限。",
                "Linked plans will recheck source availability and access.",
              );
  return (
    <Panel title={text} drawer={false} close={() => close(false)}>
      <div className="rt-bar">
        <b>{s.name}</b>
        <code>{s.origin.repo}</code>
      </div>
      <p className="rt-alert">{note}</p>
      {affected.plans.map((p) => (
        <div className="rt-bar rt-ranked" key={p.id}>
          <div className="rt-stack-sm">
            <strong>{p.name}</strong>
            <span>
              <Badge>{p.group}</Badge>　{t("有效链接", "Active links")} ·{" "}
              {p.activeLinks}
            </span>
          </div>
          {canOpen("routing") && (
            <a href={"/routing?plan=" + p.id}>
              {t("查看方案", "Review plan")} →
            </a>
          )}
        </div>
      ))}
      {affected.restricted && (
        <small>
          {t(
            "另有其他业务组引用，详情受限。",
            "Other groups also reference this source. Details are restricted.",
          )}
        </small>
      )}
      {removing && !blocked && (
        <label>
          {t(
            "请输入完整仓库名确认删除",
            "Enter the full repository name to confirm removal",
          )}
          <input
            value={typed}
            onChange={(e) => enter(e.target.value)}
            autoComplete="off"
          />
        </label>
      )}
      <footer className="rt-footer">
        <Button variant="outline" onClick={() => close(false)}>
          {blocked ? t("知道了", "Close") : t("取消", "Cancel")}
        </Button>
        {!blocked && (
          <Button
            variant={
              removing || body.enabled === false ? "destructive" : "default"
            }
            disabled={removing && typed !== s.origin.repo}
            onClick={() => close(true)}
          >
            {t("确认执行", "Confirm")}
          </Button>
        )}
      </footer>
    </Panel>
  );
}
export function useImpact() {
  const [pending, set] = useState<Impact>();
  const close = (ok: boolean) => {
    pending?.done(ok);
    set(undefined);
  };
  const dialog = pending && <Confirmation prompt={pending} close={close} />;
  async function apply(
    s: Source,
    title: string,
    body: Record<string, unknown>,
    op = "",
  ) {
    // Only the server can attest that the sole intervening change was a
    // sync. Preserve the original revision for deletes and rollbacks.
    const editing = "name" in body || "validation" in body;
    const affected = await routing.impact(
      s.id,
      editing ? s.revision : undefined,
    );
    if (
      !(await new Promise<boolean>((done) =>
        set({ s, title, body, op, affected, done }),
      ))
    )
      return false;
    await routing.change(
      editing ? { ...s, revision: affected.revision ?? s.revision } : s,
      affected.proof,
      op === "/delete" ? { repo: s.origin.repo } : body,
      op,
    );
    return true;
  }
  return { apply, dialog };
}
