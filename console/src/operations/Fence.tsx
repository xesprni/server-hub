import { useState } from "react";
import { useConfirmation } from "../ui/confirmation";
import { useAccess } from "../shell/Access";
import { useQuery } from "../hooks/useQuery";
import { QueryState } from "../ui/QueryState";
import { Dialog } from "../ui/controls";
import { Button } from "../ui/button";
import type { Host } from "../models";
import { txt, phrase } from "../locale";
import { type FenceTarget, useFence } from "./useFence";

const label = txt("双人隔离核签", "Two-admin isolation");
function Attestation({
  target,
  close,
}: {
  target: FenceTarget;
  close: (changed: boolean) => void;
}) {
  const { canOpen, me } = useAccess();
  const { host, task, release } = target;
  const lookup = canOpen("hosts");
  const check = useQuery<Host>(
    lookup ? "/hosts/" + encodeURIComponent(host) : undefined,
  );
  const prior =
    target.prior && (!check.data || target.prior.rev === check.data.rev)
      ? target.prior
      : undefined;
  const { busy, error, receipt, submit } = useFence(target, me!);
  const { ask, dialog } = useConfirmation();
  const [service, select] = useState(target.service ?? ""),
    [digest, input] = useState("");
  const [isolated, isolate] = useState(false),
    [expired, expire] = useState(false),
    [distinct, confirm] = useState(false);
  const mismatch = !!prior && prior.evidence !== digest;
  const self = prior && prior.by === me?.name;
  const verified =
    (!lookup || check.data?.revoked === true) &&
    isolated &&
    expired &&
    distinct &&
    /^[\da-fA-F]{64}$/.test(digest) &&
    !/^0+$/.test(digest) &&
    /^[\w.-]{1,80}$/.test(service);
  const ready = verified && !self && !mismatch;
  const restart = async () => {
    if (busy || !verified || !mismatch) return;
    if (
      await ask(
        txt(
          "新摘要会使原首签失效。发布仍将被阻断，并需要另一位在职管理员使用新摘要复签。确认重新发起首签？",
          "The new digest replaces the original signature. The release stays blocked until a different active administrator signs the same new digest. Start over?",
        ),
      )
    )
      await submit(service, digest, true);
  };
  return (
    <Dialog
      drawer
      title={label}
      canDismiss={() => !busy}
      close={() => close(!!receipt)}
    >
      <section className="dialog fence-form">
        {dialog}
        <h2>
          {label}
          <Button variant="ghost" data-dismiss disabled={busy}>
            {phrase("关闭")}
          </Button>
        </h2>
        <p className="attention">
          {txt(
            "仅适用于已物理隔离的退役主机。两位不同的在职管理员必须核对同一证据。超时不会自动解除阻断。",
            "For physically isolated, retired hosts only. Two distinct active administrators must verify identical evidence. Timeouts never clear a lock.",
          )}
        </p>
        <div className="facts">
          <strong>{host}</strong>
          <span>
            {release && "#" + release + " · "}
            {txt("任务", "Task")} #{task}
          </span>
        </div>
        <QueryState state={check} />
        {check.data && !check.data.revoked && (
          <p role="alert">
            {txt(
              "主机凭据仍有效，无法隔离。",
              "Host credentials are still active. Isolation is blocked.",
            )}
          </p>
        )}
        {prior && !receipt && (
          <p>
            {txt("首签管理员", "First signer")} · {prior.by}
            <code>{prior.evidence}</code>
          </p>
        )}
        {!release && !receipt && (
          <p className="hint">
            {txt(
              "任务接口不返回首签人或摘要。请独立核对交接记录，证据不同会重新开始首签。",
              "Task lookup does not expose the first signer or digest. Verify your handover record independently. A different digest restarts attestation.",
            )}
          </p>
        )}
        {self && !receipt && (!digest || !mismatch) && (
          <p role="alert">
            {txt(
              "不能复签自己的证据。",
              "You cannot countersign your own attestation.",
            )}
          </p>
        )}
        {receipt ? (
          <div role="status">
            {receipt.requires_second_admin ? (
              <>
                <strong>
                  {txt(
                    "首签已记录，等待另一位管理员复签。",
                    "First signature recorded. Awaiting a different administrator.",
                  )}
                </strong>
                <p>{me?.name}</p>
                <code>{digest}</code>
              </>
            ) : (
              <strong>
                {release
                  ? txt(
                      "双人核签完成，发布已终止。",
                      "Countersigned. Release aborted.",
                    )
                  : txt(
                      "双人核签完成，未知任务已隔离。",
                      "Countersigned. Task isolated.",
                    )}
              </strong>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) void submit(service, digest);
            }}
          >
            <fieldset disabled={busy}>
              <label>
                {phrase("服务")}
                <input
                  name="service"
                  required
                  value={service}
                  readOnly={!!target.service}
                  onChange={(e) => select(e.target.value)}
                />
              </label>
              <label>
                {txt("隔离证据摘要", "Isolation evidence")} · SHA-256
                <input
                  name="evidence_sha256"
                  required
                  autoComplete="off"
                  maxLength={64}
                  value={digest}
                  onChange={(e) => input(e.target.value)}
                />
              </label>
              {digest && mismatch && (
                <p role="alert">
                  {txt(
                    "与首签摘要不一致",
                    "Digest differs from first signature",
                  )}
                </p>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={isolated}
                  onChange={(e) => isolate(e.target.checked)}
                />
                {txt(
                  "已确认退役、物理隔离并撤销凭据",
                  "Retirement, physical isolation and revocation verified",
                )}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={expired}
                  onChange={(e) => expire(e.target.checked)}
                />
                {txt(
                  "原任务已超期，结果仍未知",
                  "Original deadline passed and result still unknown",
                )}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={distinct}
                  onChange={(e) => confirm(e.target.checked)}
                />
                {txt(
                  "已独立核对证据。如为复签，我与首签人不同且摘要完全一致。",
                  "I independently verified the evidence. If countersigning, I am a different administrator using the identical digest.",
                )}
              </label>
            </fieldset>
            {error && <p role="alert">{error}</p>}
            <Button disabled={!ready || busy} variant="destructive">
              {txt("提交隔离证据", "Submit attestation")}
            </Button>
            {mismatch && digest && (
              <div className="actions">
                <Button
                  type="button"
                  variant="outline"
                  className="danger-outline max-w-full whitespace-normal"
                  disabled={!verified || busy}
                  onClick={restart}
                >
                  {txt(
                    "提交新摘要并重新发起首签",
                    "Replace digest and sign again",
                  )}
                </Button>
              </div>
            )}
          </form>
        )}
      </section>
    </Dialog>
  );
}
export function Fence({
  target,
  refresh,
}: {
  target: FenceTarget;
  refresh?: () => void;
}) {
  const [open, set] = useState(false);
  const { can, me } = useAccess();
  if (
    !can("admin") ||
    me?.scope ||
    !target.host ||
    !/^[1-9][0-9]{0,18}$/.test(target.task) ||
    (target.release && !Number.isSafeInteger(+target.task))
  )
    return null;
  return (
    <>
      <Button
        variant="outline"
        className="danger-outline"
        onClick={() => set(true)}
      >
        {label}
      </Button>
      {open && (
        <Attestation
          key={JSON.stringify([target.task, target.prior])}
          target={target}
          close={(changed) => {
            set(false);
            if (changed) refresh?.();
          }}
        />
      )}
    </>
  );
}
