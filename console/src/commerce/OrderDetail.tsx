import { useState } from "react";
import { Button } from "../ui/button";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Drawer, Save } from "./Shared";
import { useWrite, cents, dollars } from "./useCommerce";
import { type Order, labels, kinds, term } from "./orderModel";
import { Evidence, Resolution, preview } from "./Resolution";
const ops: Record<string, string> = {
  retry: txt("重试开通或撤销", "Retry fulfillment"),
  refund: txt("按原比例退款", "Refund by source"),
  propose: txt("录入到账凭证", "Record transfer"),
  approve: txt("复核放行", "Approve transfer"),
  reject: txt("驳回", "Reject"),
};
export function Inspect({
  o,
  wise,
  done,
  close,
}: {
  o: Order;
  wise: boolean;
  done: () => void;
  close: () => void;
}) {
  const { can, me } = useAccess(),
    save = useWrite(done),
    [act, set] = useState("");
  const limit = dollars(String(BigInt(o.total) - BigInt(o.refunded)));
  const [amount, change] = useState(limit);
  const refund = preview(o, amount);
  const proposal = o.reviews.find((r) => r.state === "proposed");
  const actions = wise
    ? ["pending", "processing", "review"].includes(o.status)
      ? proposal
        ? proposal.proposer === me?.name
          ? []
          : ["approve", "reject"]
        : ["propose"]
      : []
    : [
        ...(["alert", "retry"].includes(o.job ?? "") ? ["retry"] : []),
        ...(["paid", "fulfilled"].includes(o.status) ? ["refund"] : []),
      ];
  const base = wise ? "wise" : "orders";
  const readable = actions.filter(
    (k) =>
      (!wise ||
        (can("commerce.global") &&
          !o.resolutions.some((r) => r.state === "proposed"))) &&
      can("commerce." + base + "." + k),
  );
  return (
    <Drawer
      title={
        wise
          ? txt("核销详情", "Transfer details")
          : txt("订单详情", "Order details")
      }
      close={close}
    >
      <h3>
        {kinds[o.kind]} · {labels[o.status]}
      </h3>
      <small>{o.id}</small>
      <small>
        {txt("客户", "Customer")} · {o.customer_id}
      </small>
      {o.items.map(({ offer, quantity, price }) => (
        <div className="line" key={offer.slug + offer.months}>
          <strong>
            {offer.slug} · {offer.months} {txt("个月", "months")}
          </strong>
          <span>
            USD {dollars(price)} × {quantity}
          </span>
        </div>
      ))}
      <div className="line">
        <strong>{txt("订单总额", "Order total")}</strong>
        <strong>USD {dollars(o.total)}</strong>
      </div>
      <div className="line">
        <span>
          {txt("余额", "Wallet")} · {dollars(o.wallet)}
        </span>
        <span>
          {term(o.channel)} · {dollars(o.external)}
        </span>
      </div>
      <small>
        {txt("已退", "Returned")} USD {dollars(o.refunded)} ·{" "}
        {txt("退回余额", "Wallet share")} USD {dollars(o.wallet_refunded)}
      </small>
      {o.reference && <strong>Reference · {o.reference}</strong>}
      {o.recipient && (
        <small>
          {txt("收款账户", "Recipient")} · {o.recipient}
        </small>
      )}
      {o.note && (
        <small>
          {txt("支付核对", "Reconciliation")} · {term(o.note)}
        </small>
      )}
      {o.job && (
        <p>
          {txt("履约", "Delivery")} · {term(o.job!)} · {o.attempts}{" "}
          {txt("次尝试", "attempts")} {o.job_error && term(o.job_error)}
        </p>
      )}
      {wise &&
        o.reviews.map((r) => (
          <fieldset key={r.id}>
            <legend>{term(r.state)}</legend>
            <p>
              {r.transaction_id} · {r.evidence}
            </p>
            <small>
              {r.proposer} →{" "}
              {r.reviewer ??
                txt("等待另一位复核人", "Waiting for another reviewer")}
            </small>
          </fieldset>
        ))}
      <Evidence o={o} />
      {!wise && <Resolution o={o} done={done} />}
      <div className="actions">
        {readable.map((k) => (
          <Button
            key={k}
            data-op={k}
            variant="outline"
            onClick={() => {
              if (save.reset()) {
                set(k);
                change(limit);
              }
            }}
          >
            {ops[k]}
          </Button>
        ))}
      </div>
      {act && (
        <form
          key={act}
          onSubmit={(e) => {
            e.preventDefault();
            if (act === "refund" && refund.error) return;
            void save.submit(
              e.currentTarget,
              base + "/" + o.id + "/" + act,
              (f) => ({
                expected: o.revision,
                ...(act === "refund"
                  ? { minor: cents(String(f.get("amount"))) }
                  : act === "propose"
                    ? {
                        transaction_id: String(f.get("transaction")).trim(),
                        evidence: String(f.get("evidence")).trim(),
                        currency: "USD",
                        minor: cents(String(f.get("amount"))),
                        reference: String(f.get("reference")).trim(),
                        recipient: String(f.get("recipient")).trim(),
                      }
                    : proposal
                      ? { review_id: proposal.id }
                      : {}),
              }),
            );
          }}
        >
          {act === "propose" && (
            <>
              <label>
                {txt("到账流水号", "Incoming transfer ID")}
                <input required name="transaction" maxLength={80} />
              </label>
              <label>
                Reference
                <input required name="reference" />
              </label>
              <label>
                {txt("收款账户", "Recipient")}
                <input required name="recipient" />
              </label>
              <label>
                {txt("对账凭证编号", "Statement evidence")}
                <input name="evidence" required maxLength={200} />
              </label>
            </>
          )}
          {["refund", "propose"].includes(act) && (
            <label>
              USD
              <input
                required
                inputMode="decimal"
                name="amount"
                {...(act === "refund"
                  ? {
                      value: amount,
                      onChange: (e) => change(e.target.value),
                      readOnly: o.status === "paid",
                    }
                  : {})}
              />
            </label>
          )}
          {act === "refund" && (
            <div className="split-preview" aria-live="polite">
              <small>
                {txt("剩余可退", "Refundable")} USD {limit}
                {o.status === "paid" &&
                  txt(" · 未开通只能全额退", " · Full refund required")}
              </small>
              <p>{refund.text}</p>
              {refund.error && <p role="alert">{refund.error}</p>}
            </div>
          )}
          <Save
            disabled={act === "refund" && !!refund.error}
            {...save}
            label={txt("确认", "Confirm") + " · " + ops[act]}
            danger={act === "refund" || act === "reject"}
          />
        </form>
      )}
    </Drawer>
  );
}
