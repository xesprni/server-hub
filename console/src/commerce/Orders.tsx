import { Unmatched } from "./Unmatched";
import { useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Button } from "../ui/button";
import { Inspect } from "./OrderDetail";
import { Status } from "./Shared";
import { useList, dollars } from "./useCommerce";
import { type Order, labels, kinds, term } from "./orderModel";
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
                  <small>{term(o.channel)}</small>
                </span>
                <span className="line">
                  {o.refunds.some((r) => r.state === "review") ||
                  o.resolutions.some((r) => r.state === "proposed")
                    ? txt("资金复核", "Review funds")
                    : o.job === "alert"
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
          key={open.id}
          o={open}
          wise={wise}
          done={update}
          close={() => inspect(undefined)}
        />
      )}
    </section>
  );
}
