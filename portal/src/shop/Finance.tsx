import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Plus,
  ChevronRight,
  ArrowDownLeft,
  ArrowUpRight,
  Printer,
  WalletCards,
} from "lucide-react";
import { useI18n } from "../i18n";
import { useData } from "../hooks/useData";
import {
  useWrite,
  parseAmount,
  dateTime,
  type Wallet,
  type Entry,
  type Order,
} from "../hooks/shop";
import { Panel } from "../ui/Shell";
import { Loading, Problem } from "../ui/Boundary";
import { Amount, Heading, Items, Pages, Tag } from "./Shared";
function Fund({ close }: { close: () => void }) {
  const { t } = useI18n(),
    navigate = useNavigate(),
    [input, change] = useState("");
  const amount = parseAmount(input);
  return (
    <Panel title={t("fund")} close={close}>
      <form
        className="shop fund"
        onSubmit={(e) => {
          e.preventDefault();
          if (amount > 0n) navigate("/checkout?fund=" + amount);
        }}
      >
        <label>
          {t("amount")} · USD
          <input
            inputMode="decimal"
            name="amount"
            autoComplete="off"
            value={input}
            onChange={(e) => change(e.target.value)}
            placeholder="0.00"
            required
          />
        </label>
        <small>{t("terms_topup")}</small>
        <button className="primary take" disabled={amount < 1n}>
          {t("checkoutTitle")}
        </button>
      </form>
    </Panel>
  );
}
function Detail({
  id,
  close,
  refresh,
}: {
  id: string;
  close: () => void;
  refresh: () => void;
}) {
  const { t, lang } = useI18n(),
    write = useWrite(),
    [tick, set] = useState(0),
    [confirm, prompt] = useState(false);
  const { data: o, error } = useData<Order>("/orders/" + id, tick);
  const cancel = async () => {
    if (await write.run("/orders/" + id + "/cancel")) {
      prompt(false);
      set(tick + 1);
      refresh();
    }
  };
  return (
    <Panel title={t("viewOrder")} drawer close={close}>
      {error ? (
        <Problem code={error} />
      ) : !o ? (
        <Loading />
      ) : (
        <article className="shop receipt">
          <div className="shop-row">
            <h3>{o.brand.receipt || o.brand.name}</h3>
            <Tag status={o.status} />
          </div>
          <small dir="ltr">{o.id}</small>
          <p>{dateTime(o.created_at, lang)}</p>
          <h2>{t("kind_" + o.kind)}</h2>
          <Items items={o.items} />
          <div className="shop-row due">
            <strong>{t("due")}</strong>
            <b>
              USD <Amount value={o.total} />
            </b>
          </div>
          {o.wallet !== "0" && (
            <div className="shop-row">
              <span>{t("walletUsed")}</span>
              <Amount value={o.wallet} />
            </div>
          )}
          {o.external !== "0" && (
            <div className="shop-row">
              <span>{t(o.channel)}</span>
              <Amount value={o.external} />
            </div>
          )}
          {o.refunded !== "0" && (
            <div className="shop-row">
              <span>{t("state_refunded")}</span>
              <Amount value={o.refunded} />
            </div>
          )}
          {o.reference && (
            <small>
              {t("reference")} · {o.reference}
            </small>
          )}
          {o.paid_at ? (
            <p>
              {t("paidOn")} · {dateTime(o.paid_at, lang)}
            </p>
          ) : (
            <small>
              {t("deadline")} · {dateTime(o.expires_at, lang)}
            </small>
          )}
          <small>{o.terms[o.locale] ?? o.terms.en}</small>
          <div className="buttons">
            {["pending", "processing", "paid", "review", "refunding"].includes(
              o.status,
            ) && (
              <Link className="primary" to={"/payment/" + id}>
                {t(o.status === "pending" ? "resume" : "track")}
              </Link>
            )}
            {o.status === "pending" && (
              <button
                className="secondary"
                disabled={write.busy || o.payment === "canceling"}
                onClick={confirm ? cancel : () => prompt(true)}
              >
                {t(confirm ? "confirmCancel" : "cancelOrder")}
              </button>
            )}
            {o.paid_at && (
              <button className="secondary" onClick={() => window.print()}>
                <Printer />
                {t("print")}
              </button>
            )}
          </div>
          {write.error && <p role="alert">{t(write.error)}</p>}
        </article>
      )}
    </Panel>
  );
}
function History({
  ledger,
  rev,
  view,
}: {
  ledger: boolean;
  rev: number;
  view: (id: string) => void;
}) {
  const [filter, set] = useState(""),
    [offset, page] = useState(0),
    { t, lang } = useI18n();
  const path = ledger ? "/wallet/ledger?kind=" : "/orders?status=";
  const { data, error } = useData<(Entry | Order)[]>(
    path + filter + "&offset=" + offset,
    rev,
  );
  return (
    <section className="panel history">
      <div className="shop-row">
        <h2>{t(ledger ? "journal" : "ordersTitle")}</h2>
        <select
          aria-label={t("filter")}
          value={filter}
          onChange={(e) => {
            page(0);
            set(e.target.value);
          }}
        >
          <option value="">{t("all")}</option>
          {(ledger
            ? [
                "topup",
                "purchase",
                "hold",
                "capture",
                "release",
                "adjust",
                "refund",
                "reversal",
              ]
            : [
                "pending",
                "processing",
                "review",
                "paid",
                "fulfilled",
                "canceled",
                "expired",
                "failed",
                "refunding",
                "refunded",
              ]
          ).map((k) => (
            <option value={k} key={k}>
              {t((ledger ? "entry_" : "state_") + k)}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <Problem code={error} />
      ) : !data ? (
        <Loading />
      ) : !data.length ? (
        <p className="shop-empty">{t("emptyList")}</p>
      ) : (
        data.map((row) =>
          "available" in row ? (
            <div key={row.id} className="shop-row entry">
              <span className="mini">
                {BigInt(row.minor) > 0n ? <ArrowDownLeft /> : <ArrowUpRight />}
              </span>
              <div>
                <strong>{t("entry_" + row.kind)}</strong>
                <small>{dateTime(row.at, lang)}</small>
              </div>
              <div>
                <b>
                  <Amount
                    value={row.minor !== "0" ? row.minor : row.held_delta}
                  />
                </b>
                <small>
                  {t(row.minor === "0" ? "held" : "available")}{" "}
                  <Amount
                    value={row.minor === "0" ? row.held : row.available}
                  />
                </small>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="shop-row order-line"
              key={row.id}
              data-order={row.id}
              onClick={() => view(row.id)}
            >
              <div>
                <strong>{t("kind_" + row.kind)}</strong>
                <small>
                  {dateTime(row.created_at, lang)} · {row.id.slice(0, 8)}
                </small>
              </div>
              <Tag status={row.status} />
              <Amount value={row.total} />
              <ChevronRight className="forward" />
            </button>
          ),
        )
      )}
      <Pages offset={offset} count={data?.length ?? 0} page={page} />
    </section>
  );
}
export default function Finance() {
  const [params, set] = useSearchParams(),
    { t } = useI18n(),
    [rev, update] = useState(0);
  const { data: w, error } = useData<Wallet>("/wallet", rev);
  const ledger = params.get("tab") === "ledger",
    order = params.get("order");
  if (error) return <Problem code={error} />;
  if (!w) return <Loading />;
  const close = () => set({}, { replace: true });
  return (
    <section className="frame page-space shop finance">
      <Heading title={t("finance")} />
      <article className="notice balance-card">
        <div>
          <span>
            <WalletCards />
            {t("available")} · USD
          </span>
          <strong>
            <Amount value={w.available} />
          </strong>
          <small>
            {t("held")} <Amount value={w.held} />
          </small>
        </div>
        <button
          className="primary"
          data-fund
          onClick={() => set({ fund: "1" })}
        >
          <Plus />
          {t("fund")}
        </button>
      </article>
      <div className="picker">
        {["ordersTitle", "journal"].map((key, i) => (
          <button
            key={key}
            aria-pressed={ledger === !!i}
            onClick={() => set(i ? { tab: "ledger" } : {})}
          >
            {t(key)}
          </button>
        ))}
      </div>
      <History
        key={String(ledger)}
        ledger={ledger}
        rev={rev}
        view={(order) => set({ order })}
      />
      {params.has("fund") && <Fund close={close} />}
      {order && (
        <Detail id={order} close={close} refresh={() => update(rev + 1)} />
      )}
    </section>
  );
}
