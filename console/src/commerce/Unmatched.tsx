import { term } from "./orderModel";
import { useState } from "react";
import { Button } from "../ui/button";
import { txt } from "../locale";
import { dollars, useList } from "./useCommerce";
import { Status } from "./Shared";
type Fact = {
  transaction_id: string;
  order_id: string | null;
  recipient: string;
  cause: string;
  amount: string;
  at: string;
};
export function Unmatched({ refresh }: { refresh: number }) {
  const [offset, page] = useState(0);
  const { data, error } = useList<Fact[]>(
    "wise/unmatched?offset=" + offset,
    refresh,
  );
  if (!data) return <Status error={error} />;
  return (
    <details className="table-card transfers">
      <summary>
        {txt("待匹配流水", "Unmatched transfers")} · {data.length}
      </summary>
      {data.map((item) => (
        <div key={item.transaction_id + item.cause} className="commerce-row">
          <span>
            {item.transaction_id}
            <small>{new Date(item.at).toLocaleString()}</small>
          </span>
          <span>
            {item.recipient}
            <small>
              {item.order_id ?? txt("缺少有效附言", "Missing reference")}
            </small>
          </span>
          <strong>USD {dollars(item.amount)}</strong>
          <span>{term(item.cause)}</span>
        </div>
      ))}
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
    </details>
  );
}
