import { txt as t } from "../locale";
import { n, type Health } from "./model";

export function summary(h?: Health) {
  if (!h) return "";
  const flags = [
    t("未决冲突 ", "Conflicts ") + n(h.unresolved || 0),
    t("组内阻断 ", "Group errors ") + n(h.groupErrors || 0),
    t("未处理限制 ", "Unresolved restrictions ") + n(h.blocking || 0),
    t("已排除 ", "Excluded ") + n(h.excluded || 0),
    t("待确认 ", "Pending confirmation ") + n(h.pendingReview || 0),
  ];
  if (h.state === "blocked") flags.push(t("已阻断", "Blocked"));
  if (h.excluded)
    flags.push(
      t(
        "已排除 " + n(h.excluded) + " 项（匹配有变化）",
        n(h.excluded) + " excluded · behavior differs",
      ),
    );
  if (h.converted)
    flags.push(
      t("已替代 " + n(h.converted) + " 项", n(h.converted) + " replacements"),
    );
  if (h.terminal) flags.push(t("终结覆盖 ", "Final coverage ") + n(h.terminal));
  if (h.mergedOnly)
    flags.push(
      t(
        "仅合并配置 · 不可单发 LIST 或 DNS",
        "Merged only · no standalone LIST or DNS",
      ),
    );
  if (h.deviceUnverified)
    flags.push(
      t("Shadowrocket 未真机实测", "Shadowrocket · unverified on device"),
    );
  if (h.excluded || h.converted)
    flags.push(
      t(
        "原匹配流量可能改走后续规则、直连或最终出口，私有名称也可能转入代理。",
        "Traffic can fall through to direct access, a later rule or the final route. Private names may reach a proxy.",
      ),
    );
  return flags.join(" · ");
}
export function Status({
  health: h,
  detail = false,
}: {
  health?: Health;
  detail?: boolean;
}) {
  if (!h) return <small role="status">{t("待校验", "Not validated")}</small>;
  return (
    <div className="rt-stack-sm rt-health">
      <div className="rt-actions">
        <span
          className={
            "rt-pill " +
            (h.state === "ready" && h.enabled !== false ? "good" : "warn")
          }
        >
          {h.enabled === false
            ? t("已停用 · 禁止签发", "Disabled · cannot issue")
            : h.state === "blocked"
              ? t("已阻断", "Blocked")
              : h.state === "limited"
                ? h.excluded
                  ? t(
                      "可生成（含 " + n(h.excluded) + " 项排除）",
                      "Ready with " + n(h.excluded) + " exclusions",
                    )
                  : t("受限可生成", "Limited output")
                : t("校验通过 · 零排除", "Validated · no exclusions")}
        </span>
        {!!h.excluded && (
          <span className="rt-pill warn">
            {t(
              "已排除 " + n(h.excluded) + " 项（匹配有变化）",
              n(h.excluded) + " excluded · behavior differs",
            )}
          </span>
        )}
        {!!h.converted && (
          <span className="rt-pill warn">
            {t("已替代 ", "Replaced ") + n(h.converted)}
          </span>
        )}
        {!!h.terminal && (
          <span className="rt-pill warn">
            {t("终结覆盖 ", "Final coverage ") + n(h.terminal)}
          </span>
        )}
        {h.mergedOnly && (
          <span className="rt-pill warn">{t("仅合并配置", "Merged only")}</span>
        )}
        {h.access && h.access !== "verified" && (
          <span className="rt-pill warn">
            {h.access === "denied"
              ? t(
                  "无订阅权限 · 成员不可见",
                  "No subscription permission · members hidden",
                )
              : h.access === "unbound"
                ? t("未绑定订阅", "No subscription bound")
                : t("授权节点不可用", "Authorized nodes unavailable")}
          </span>
        )}
        {h.deviceUnverified && (
          <span className="rt-pill warn">
            {t("未真机实测", "Not device-tested")}
          </span>
        )}
      </div>
      {h.groupCount !== undefined ||
      h.unresolved ||
      h.needsReview ||
      h.excluded ||
      h.converted ? (
        <small className="pg-metrics">
          <span>
            {t("未决冲突 ", "Conflicts ")}
            {n(h.unresolved || 0)}
          </span>
          <span>
            {t("组内阻断 ", "Group errors ")}
            {n(h.groupErrors || 0)}
          </span>
          <span>
            {t("未处理限制 ", "Unresolved restrictions ")}
            {n(h.blocking || 0)}
          </span>
          <span>
            {t("已排除 ", "Excluded ")}
            {n(h.excluded || 0)}
          </span>
          <span>
            {t("待确认 ", "Pending confirmation ")}
            {n(h.pendingReview || 0)}
          </span>
        </small>
      ) : null}
      {detail && (
        <>
          <small>
            {h.groupCount === undefined &&
              !h.unresolved &&
              !h.needsReview &&
              !h.excluded &&
              !h.converted && (
                <>
                  {t("未处理限制 ", "Unresolved restrictions ")}
                  {n(h.blocking || 0)} · {t("已排除 ", "Excluded ")}
                  {n(h.excluded || 0)} ·{" "}
                </>
              )}
            {t("可用格式 ", "Available formats ")}
            {h.state === "blocked"
              ? t("待校验", "Pending review")
              : h.formats.join(" / ").toUpperCase() || t("无", "None")}
          </small>
          {h.mergedOnly && (
            <strong>
              {t(
                "不可导出完整独立规则集、LIST 或纯域名 DNS。",
                "Full standalone rules, LIST and DNS domains are unavailable.",
              )}
            </strong>
          )}
          {h.deviceUnverified && (
            <small>
              {t(
                "Shadowrocket 仅经配置解析，未在真机导入实测。",
                "Shadowrocket syntax checked only. No device import test.",
              )}
            </small>
          )}
          {!!(h.excluded || h.converted) && (
            <p className="rt-alert">
              {t(
                "完整匹配已改变。原流量可能改走后续规则、直连或最终出口，私有名称也可能转入代理。",
                "Matching differs. Traffic may fall through to direct access, another rule or the final route. Private names may reach a proxy.",
              )}
            </p>
          )}
        </>
      )}
    </div>
  );
}
