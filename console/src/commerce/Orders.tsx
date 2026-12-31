import { Unmatched } from "./Unmatched";
import { useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Button } from "../ui/button";
import { Drawer, Save, Status } from "./Shared";
import { useList, useWrite, cents, dollars } from "./useCommerce";
import { type Order, labels, kinds } from "./orderModel";
const ops: Record<string, string> = {
  retry: txt("重试开通或撤销", "Retry fulfillment"),
  refund: txt("按原比例退款", "Refund by source"),
  propose: txt("录入到账凭证", "Record transfer"),
  approve: txt("复核放行", "Approve transfer"),
  reject: txt("驳回", "Reject"),
};
function Inspect({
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
  const readable = actions.filter((k) => can("commerce." + base + "." + k));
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
          {o.channel} · {dollars(o.external)}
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
          {txt("支付核对", "Reconciliation")} · {o.note}
        </small>
      )}
      {o.job && (
        <p>
          {txt("履约", "Delivery")} · {o.job} · {o.attempts}{" "}
          {txt("次尝试", "attempts")} {o.job_error}
        </p>
      )}
      {wise &&
        o.reviews.map((r) => (
          <fieldset key={r.id}>
            <legend>{r.state}</legend>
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
      <div className="actions">
        {readable.map((k) => (
          <Button key={k} data-op={k} variant="outline" onClick={() => set(k)}>
            {ops[k]}
          </Button>
        ))}
      </div>
      {act && (
        <form
          key={act}
          onSubmit={(e) => {
            e.preventDefault();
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
                defaultValue={
                  act === "refund"
                    ? dollars(String(BigInt(o.total) - BigInt(o.refunded)))
                    : ""
                }
              />
            </label>
          )}
          <Save
            {...save}
            label={txt("确认", "Confirm") + " · " + ops[act]}
            danger={act === "refund" || act === "reject"}
          />
        </form>
      )}
    </Drawer>
  );
}
export default function Orders({
  refreshAt,
  wise,
}: {
  refreshAt: number;
  wise: boolean;
}) {
  const { can } = useAccess();
  const [state, filter] = useState(""),
    [kind, choose] = useState(""),
    [offset, page] = useState(0),
    [rev, refresh] = useState(0),
    [open, inspect] = useState<Order>();
  const { data, error } = useList<Order[]>(
    (wise ? "wise" : "orders") +
      "?status=" +
      state +
      "&kind=" +
      kind +
      "&offset=" +
      offset,
    refreshAt,
    rev,
  );
  const update = () => {
    inspect(undefined);
    refresh((n) => n + 1);
  };
  return (
    <section className="commerce-subview">
      {wise && can("commerce.global") && (
        <Unmatched refresh={refreshAt + rev} />
      )}
      <div className="line">
        <h2>
          {wise
            ? txt("Wise 对账核销", "Wise transfers")
            : txt("全部订单", "All orders")}
        </h2>
        <div className="actions">
          <select
            aria-label={txt("订单类型", "Order type")}
            value={kind}
            onChange={(e) => {
              choose(e.target.value);
              page(0);
            }}
          >
            <option value="">{txt("全部类型", "All types")}</option>
            {Object.entries(kinds).map(([v, k]) => (
              <option key={v} value={v}>
                {k}
              </option>
            ))}
          </select>
          <select
            aria-label={txt("订单状态", "Order status")}
            value={state}
            onChange={(e) => {
              filter(e.target.value);
              page(0);
            }}
          >
            <option value="">{txt("全部状态", "All statuses")}</option>
            {Object.entries(labels).map(([v, k]) => (
              <option key={v} value={v}>
                {k}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            aria-label={txt("刷新", "Refresh")}
            onClick={update}
          >
            <RefreshCw />
          </Button>
        </div>
      </div>
      {!data ? (
        <Status error={error} />
      ) : (
        <>
          <div className="table-card">
            <div className="commerce-head">
              <span>{wise ? "Reference" : txt("订单号", "Order")}</span>
              <span>{txt("客户", "Customer")}</span>
              <span>USD</span>
              <span>{txt("状态", "Status")}</span>
            </div>
            {data.map((o) => (
              <button
                key={o.id}
                data-order={o.id}
                className="commerce-row"
                onClick={() => inspect(o)}
              >
                <span>
                  <strong>{wise ? o.reference : o.id.slice(0, 12)}</strong>
                  <small>{new Date(o.created_at).toLocaleString()}</small>
                </span>
                <span>
                  {o.customer_id.slice(0, 12)}
                  <small>{kinds[o.kind]}</small>
                </span>
                <span>
                  {dollars(wise ? o.external : o.total)}
                  <small>{o.channel}</small>
                </span>
                <span className="line">
                  {o.job === "alert"
                    ? txt("履约告警", "Alert")
                    : labels[o.status]}
                  <ChevronRight size={14} />
                </span>
              </button>
            ))}
            {!data.length && (
              <p className="commerce-empty">
                {txt("暂无匹配的订单", "No matching orders")}
              </p>
            )}
          </div>
          <div className="actions">
            {offset > 0 && (
              <Button variant="outline" onClick={() => page(offset - 50)}>
                {txt("上一页", "Previous")}
              </Button>
            )}
            {data.length === 50 && (
              <Button variant="outline" onClick={() => page(offset + 50)}>
                {txt("下一页", "Next")}
              </Button>
            )}
          </div>
        </>
      )}
      {open && (
        <Inspect
          o={open}
          wise={wise}
          done={update}
          close={() => inspect(undefined)}
        />
      )}
    </section>
  );
}
