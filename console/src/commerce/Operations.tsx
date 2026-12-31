import { useState } from "react";
import { useAccess } from "../shell/Access";
import { txt } from "../locale";
import { Button } from "../ui/button";
import Customers from "./Customers";
import Orders from "./Orders";
export default function Operations({ refreshAt }: { refreshAt: number }) {
  const { can } = useAccess();
  const options = [
    ["customers", txt("客户", "Customers")],
    ["orders", txt("订单中心", "Orders")],
    ["wise", txt("Wise 核销", "Wise reconciliation")],
  ].filter(([key]) => can("commerce." + key + ".read"));
  const [active, choose] = useState(options[0]?.[0]);
  return (
    <section className="commerce">
      <nav className="context-tabs">
        {options.map(([k, title]) => (
          <Button
            key={k}
            data-shop-tab={k}
            variant={active === k ? "outline" : "ghost"}
            aria-pressed={active === k}
            onClick={() => choose(k)}
          >
            {title}
          </Button>
        ))}
      </nav>
      {active === "customers" ? (
        <Customers refreshAt={refreshAt} />
      ) : (
        <Orders key={active} refreshAt={refreshAt} wise={active === "wise"} />
      )}
    </section>
  );
}
