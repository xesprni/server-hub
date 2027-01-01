import { wiseEvidence } from "./returnEvidence";
import { useState } from "react";
import { type Order, term } from "./orderModel";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Button } from "../ui/button";
import { Save } from "./Shared";
import { cents, dollars, useWrite } from "./useCommerce";

export function split(o: Order, value: string) {
  const amount = BigInt(cents(value));
  const remaining = BigInt(o.total) - BigInt(o.refunded);
  if (amount > remaining)
    throw Error(txt("超过剩余可退金额", "Exceeds remaining amount"));
  if (o.status === "paid" && amount !== BigInt(o.total))
    throw Error(txt("未开通只能全额退款", "Full refund required"));
  const wallet =
    ((BigInt(o.refunded) + amount) * BigInt(o.wallet)) / BigInt(o.total) -
    BigInt(o.wallet_refunded);
  const external = amount - wallet;
  const invalid =
    ["crypto", "wise"].includes(o.channel) &&
    external > 0n &&
    external !== BigInt(o.external);
  return {
    wallet: dollars(String(wallet)),
    external: dollars(String(external)),
    invalid,
  };
}
export function preview(o: Order, value: string) {
  try {
    const s = split(o, value);
    return {
      text:
        txt("余额", "Wallet") +
        " $" +
        s.wallet +
        " · " +
        term(o.channel) +
        " $" +
        s.external,
      error: s.invalid
        ? txt("此通道只能全额退回外部款项", "Return the full external share")
        : "",
    };
  } catch (e) {
    return { text: "", error: (e as Error).message };
  }
}

export function Evidence({ o }: { o: Order }) {
  return (
    <>
      {o.refunds.map((r) => (
        <fieldset key={r.id}>
          <legend>
            {txt("退款", "Refund")} ·{" "}
            {r.state === "pending"
              ? txt("处理中", "Processing")
              : term(r.state === "failed" ? "return_failed" : r.state)}{" "}
            · USD {dollars(r.amount)}
          </legend>
          <small>
            {new Date(r.created_at).toLocaleString()} · {r.id}
          </small>
          <p>
            {txt("余额", "Wallet")} {dollars(r.wallet)} · {term(o.channel)}{" "}
            {dollars(r.external)}
          </p>
          {r.actor && (
            <small>
              {r.actor} · {r.reason}
            </small>
          )}
          {r.external_id && (
            <small>
              {txt("外部流水", "External ID")} · {r.external_id}
            </small>
          )}
          {r.note && <strong>{term(r.note)}</strong>}
          {r.state === "pending" && r.next_at && (
            <small>
              {txt("下次核对", "Next check")} ·{" "}
              {new Date(r.next_at).toLocaleString()} · {r.attempts}
            </small>
          )}
          {r.observed && (
            <p>
              {txt("实际借记", "Actual debit")} USD {dollars(r.observed)} ·{" "}
              {txt("差额", "Difference")} {difference(r.observed, r.external)}
            </p>
          )}
          {r.debits?.map((d) => (
            <small key={d.event}>
              {txt("借记凭证", "Debit evidence")} · {d.event} · USD{" "}
              {dollars(d.minor)}
            </small>
          ))}
        </fieldset>
      ))}
      {o.exceptions.map((e) => (
        <fieldset key={e.id}>
          <legend>
            {term(e.cause)} ·{" "}
            {e.resolved_at
              ? txt("已结案", "Resolved")
              : txt("异常记录", "Exception")}
          </legend>
          <small>
            {e.transaction_id} · USD {dollars(e.amount)}
          </small>
          {e.evidence.atoms && (
            <small>
              {e.evidence.asset} · {e.evidence.network} · {e.evidence.atoms}{" "}
              {txt("最小单位", "atomic units")}
            </small>
          )}
        </fieldset>
      ))}
      {o.resolutions.map((x) => (
        <fieldset key={x.id}>
          <legend>
            {term(x.action)} · {term(x.state)}
          </legend>
          <p>
            {x.proposer} · {x.reason} · {x.evidence}
          </p>
          {x.external_id && (
            <p>
              {x.external_id} {x.observed && " · USD " + dollars(x.observed)}
            </p>
          )}
          {x.reviewer && (
            <p>
              {x.reviewer} · {x.decision} · {x.verification}
            </p>
          )}
        </fieldset>
      ))}
    </>
  );
}
function difference(observed: string, due: string) {
  const delta = BigInt(observed) - BigInt(due);
  return (
    (delta < 0n ? "−" : "+") +
    "$" +
    dollars(String(delta < 0n ? -delta : delta))
  );
}
export function Resolution({ o, done }: { o: Order; done: () => void }) {
  const { can, me } = useAccess(),
    save = useWrite(done);
  const [action, set] = useState(""),
    [observed, change] = useState(""),
    [reference, setReference] = useState("");
  const refund = o.refunds.find((r) => r.state === "review");
  const proposal = o.resolutions.find((r) => r.state === "proposed");
  const exceptions = o.exceptions.filter((e) => !e.resolved_at);
  if (!can("commerce.global") || o.reviews.some((r) => r.state === "proposed"))
    return null;
  const items = proposal
    ? proposal.proposer === me?.name
      ? []
      : ["approve", "reject"]
    : refund
      ? [
          "refund_retry",
          ...(!refund.observed && !refund.debits?.length
            ? ["refund_void"]
            : []),
          "refund_post",
        ]
      : o.status === "review"
        ? [
            ...(!exceptions.some((e) => BigInt(e.amount) > 0n)
              ? ["close_unpaid"]
              : []),
            "close_returned",
          ]
        : exceptions.length &&
            !["pending", "processing", "refunding"].includes(o.status)
          ? ["exception_returned"]
          : [];
  const name = (k: string) =>
    k === "approve"
      ? txt("批准结案", "Approve resolution")
      : k === "reject"
        ? txt("驳回申请", "Reject request")
        : term(k);
  const op = (k: string) => (proposal ? k : "propose");
  const post = action === "refund_post";
  const wise = post && o.channel === "wise" && refund;
  let value: string | undefined;
  let diff = "";
  if (post && refund && observed) {
    try {
      value = cents(observed);
      diff = difference(value, refund.external);
    } catch {
      diff = txt("请输入正确金额", "Check amount");
    }
  }
  const bank = wise ? wiseEvidence(wise, value) : undefined;
  const invalidReference =
    wise &&
    !wise.external_id &&
    !(o.sandbox ? /^[a-zA-Z0-9_.-]{1,180}$/ : /^[0-9]{1,20}$/).test(
      reference.trim(),
    );
  const blocked = post && (!value || !!bank?.blocked || !!invalidReference);
  return (
    <>
      <div className="actions">
        {items
          .filter((k) => can("commerce.orders." + op(k)))
          .map((k) => (
            <Button
              variant="outline"
              key={k}
              data-resolution={k}
              onClick={() => {
                if (save.reset()) {
                  set(k);
                  setReference(refund?.external_id ?? "");
                  change(
                    refund && o.channel !== "wise"
                      ? dollars(refund.external)
                      : refund?.observed
                        ? dollars(refund.observed)
                        : "",
                  );
                }
              }}
            >
              {name(k)}
            </Button>
          ))}
      </div>
      {action && (
        <form
          key={action}
          onSubmit={(e) => {
            e.preventDefault();
            if (blocked) return;
            void save.submit(
              e.currentTarget,
              "orders/" + o.id + "/" + op(action),
              (f) => ({
                expected: o.revision,
                evidence: String(f.get("evidence")).trim(),
                ...(proposal
                  ? { review_id: proposal.id }
                  : {
                      action,
                      refund_id: refund?.id,
                      external_id:
                        String(f.get("external_id") ?? "").trim() || undefined,
                      observed: post ? value : undefined,
                    }),
              }),
            );
          }}
        >
          <strong>{name(action)}</strong>
          {(post || action.endsWith("_returned")) && (
            <label>
              {txt("退回流水号", "Return ID")}
              <input
                required
                name="external_id"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                readOnly={!!refund?.external_id}
              />
            </label>
          )}
          {post && (
            <label>
              {txt("实际借记金额", "Verified debit")} · USD
              <input
                required
                inputMode="decimal"
                value={observed}
                onChange={(e) => change(e.target.value)}
                readOnly={o.channel !== "wise" || !!refund?.observed}
              />
              <small>
                {o.channel === "wise"
                  ? txt("核销差额", "Write-off") + " " + diff
                  : txt(
                      "须与外部退款金额一致，不允许手续费差额",
                      "The external amount must match. No fee difference is allowed.",
                    )}
              </small>
              {bank && (
                <small data-tolerance>
                  {bank.hint}
                  {invalidReference && (
                    <strong>
                      {o.sandbox
                        ? txt("请输入有效流水号", "Enter a valid return ID")
                        : txt(
                            "请输入 1 至 20 位数字流水号",
                            "Enter a 1–20 digit return ID",
                          )}
                    </strong>
                  )}
                  {bank.blocked && (
                    <strong role="alert">
                      {txt(
                        "金额不符，请核实银行借记",
                        "Check the bank debit amount",
                      )}
                    </strong>
                  )}
                </small>
              )}
            </label>
          )}
          <label>
            {txt("独立核对凭证编号", "Independent evidence ID")}
            <input required name="evidence" maxLength={200} />
          </label>
          <label className="commerce-check">
            <input type="checkbox" required />
            {txt(
              "已核实银行或网关最终结果及全部差额",
              "I verified the provider outcome and all differences",
            )}
          </label>
          <Save
            {...save}
            danger
            disabled={blocked}
            label={
              proposal
                ? name(action)
                : txt("提交另一人复核", "Request independent review")
            }
          />
        </form>
      )}
    </>
  );
}
