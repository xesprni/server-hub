import { ChevronRight } from "lucide-react";
import { Direct } from "./Notices";
import { validCustomer } from "./links";
import { CustomerServices } from "./CustomerServices";
import { eventName } from "./events";
import { useState } from "react";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Button } from "../ui/button";
import { Pill } from "../ui/status";
import { Drawer, Save, Status } from "./Shared";
import { cents, useList, useWrite, type Customer } from "./useCommerce";
function Detail({
  id,
  close,
  done,
  refreshAt,
}: {
  id: string;
  close: () => void;
  done: () => void;
  refreshAt: number;
}) {
  const { can } = useAccess();
  const { data, error } = useList<{
    customer: Customer;
    events: { action: string; at: string }[];
  }>("customers/" + id, refreshAt);
  const [action, select] = useState("");
  const save = useWrite(done);
  const choose = (next: string) => {
    if (save.reset()) select(next);
  };
  const user = data?.customer;
  const ops: Record<string, string> = {
    adjust: txt("余额调账", "Adjust balance"),
    freeze: txt("冻结并撤销会话", "Freeze and revoke sessions"),
    unfreeze: txt("解冻客户", "Unfreeze customer"),
    revoke: txt("撤销全部会话", "Revoke all sessions"),
  };
  return (
    <Drawer title={txt("客户详情", "Customer details")} close={close}>
      {!user ? (
        <Status error={error} />
      ) : (
        <>
          <h3>{user.nickname || user.email}</h3>
          <p>
            {user.email} · {user.locale} · {user.timezone}
          </p>
          <small>{user.id}</small>
          <div className="actions">
            {can("commerce.global") &&
              can("commerce.wallet.adjust") &&
              user.verified && (
                <Button variant="outline" onClick={() => choose("adjust")}>
                  {ops.adjust}
                </Button>
              )}
            {user.verified &&
              can("commerce.global") &&
              can("commerce.customers.notify") && (
                <Button
                  data-notify
                  variant="outline"
                  onClick={() => choose("notify")}
                >
                  {txt("定向通知", "Direct message")}
                </Button>
              )}
            {user.frozen ? (
              can("commerce.customers.review") && (
                <Button onClick={() => choose("unfreeze")}>
                  {ops.unfreeze}
                </Button>
              )
            ) : (
              <>
                {can("commerce.customers.restrict") && (
                  <Button variant="outline" onClick={() => choose("freeze")}>
                    {ops.freeze}
                  </Button>
                )}
                {can("commerce.sessions.revoke") && (
                  <Button variant="outline" onClick={() => choose("revoke")}>
                    {ops.revoke}
                  </Button>
                )}
              </>
            )}
          </div>
          {action === "notify" ? (
            <Direct customer={user} done={done} />
          ) : (
            action && (
              <form
                key={action}
                onSubmit={(e) => {
                  e.preventDefault();
                  void save.submit(
                    e.currentTarget,
                    "customers/" + id + "/" + action,
                    (f) => ({
                      expected:
                        action === "adjust"
                          ? user.wallet_version
                          : user.revision,
                      ...(action === "adjust"
                        ? {
                            direction: String(f.get("direction")),
                            minor: cents(String(f.get("amount"))),
                          }
                        : {}),
                    }),
                  );
                }}
              >
                {action === "adjust" && (
                  <>
                    <label>
                      {txt("调账方向", "Direction")}
                      <select name="direction">
                        <option value="credit">
                          {txt("增加余额", "Credit")}
                        </option>
                        <option value="debit">
                          {txt("扣减余额", "Debit")}
                        </option>
                      </select>
                    </label>
                    <label>
                      USD
                      <input name="amount" inputMode="decimal" required />
                    </label>
                  </>
                )}
                <Save
                  label={txt("确认", "Confirm") + " · " + ops[action]}
                  danger={action !== "unfreeze"}
                  {...save}
                />
              </form>
            )
          )}
          {!action && can("commerce.customers.services.read") && (
            <CustomerServices id={id} refreshAt={refreshAt} done={done} />
          )}
          <h3>{txt("安全记录", "Security history")}</h3>
          {data?.events.map((e, i) => (
            <div className="line" key={i}>
              <span>{eventName(e.action)}</span>
              <small>{new Date(e.at).toLocaleString()}</small>
            </div>
          ))}
        </>
      )}
    </Drawer>
  );
}
export default function Customers({ refreshAt }: { refreshAt: number }) {
  const [id, open] = useState(() => {
      const values = new URLSearchParams(location.search).getAll("customer");
      return values.length === 1 && validCustomer(values[0]) ? values[0] : "";
    }),
    [version, refresh] = useState(0),
    [cursors, page] = useState<string[]>([]),
    [query, search] = useState("");
  const { data, error } = useList<Customer[]>(
    "customers" + (cursors.length ? "?after=" + cursors.at(-1) : ""),
    refreshAt,
    version,
  );
  if (!data) return <Status error={error} />;
  const rows = data.filter((r) =>
    [r.nickname, r.email, r.id]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  return (
    <section className="commerce-subview">
      <div className="line">
        <h2>{txt("客户目录", "Directory")}</h2>
        <input
          type="search"
          value={query}
          placeholder={txt("筛选本页客户", "Filter this page")}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <div className="table-card">
        {!rows.length && (
          <p className="commerce-empty">
            {txt("暂无匹配的客户", "No matching customers")}
          </p>
        )}
        {!!rows.length && (
          <div className="commerce-head">
            <span>{txt("客户", "Customer")}</span>
            <span>{txt("语言与时区", "Locale & time zone")}</span>
            <span>{txt("账户验证", "Verification")}</span>
            <span>{txt("当前状态", "Status")}</span>
          </div>
        )}
        {rows.map((r) => (
          <button
            key={r.id}
            className="commerce-row"
            onClick={() => open(r.id)}
          >
            <span>
              <strong>{r.nickname || r.email}</strong>
              <small>{r.nickname ? r.email : r.id.slice(0, 8)}</small>
            </span>
            <span>
              {r.locale} · {r.timezone}
            </span>
            <small>
              {r.enrolled ? "TOTP · " : ""}
              {r.verified
                ? txt("已验证", "Verified")
                : txt("待验证", "Pending")}
            </small>
            <span className="line">
              <Pill tone={r.frozen ? "warn" : "ok"}>
                {r.frozen ? txt("已冻结", "Frozen") : txt("正常", "Active")}
              </Pill>
              <ChevronRight size={14} />
            </span>
          </button>
        ))}
      </div>
      <div className="actions">
        {!!cursors.length && (
          <Button variant="outline" onClick={() => page(cursors.slice(0, -1))}>
            {txt("上一页", "Previous")}
          </Button>
        )}
        {data.length === 100 && (
          <Button
            variant="outline"
            onClick={() => page([...cursors, data.at(-1)!.id])}
          >
            {txt("下一页", "Next")}
          </Button>
        )}
      </div>
      {id && (
        <Detail
          id={id}
          refreshAt={refreshAt}
          close={() => open("")}
          done={() => {
            open("");
            refresh((x) => x + 1);
          }}
        />
      )}
    </section>
  );
}
