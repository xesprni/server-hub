import { whenVisible } from "../hooks/visible";
import { createPortal } from "react-dom";
import { useEffect, useState, useRef } from "react";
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
import { Invoice } from "./Invoice";
import { Amount, Heading, Pages, Tag } from "./Shared";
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
        <div className="presets" role="group" aria-label={t("amount")}>
          {[10, 25, 50, 100].map((n) => (
            <button
              type="button"
              key={n}
              aria-pressed={amount === BigInt(n) * 100n}
              onClick={() => change(String(n))}
            >
              ${n}
            </button>
          ))}
        </div>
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
  const { t } = useI18n(),
    write = useWrite(),
    [tick, set] = useState(0),
    [confirm, prompt] = useState(false);
  const watching = useRef(false);
  const [sent, submitted] = useState(false);
  const { data: o, error, revision } = useData<Order>("/orders/" + id, tick);
  useEffect(() => {
    if (!o || error || revision !== tick) return;
    if (o.payment === "canceling") watching.current = true;
    if (!watching.current) return;
    if (!["pending", "processing"].includes(o.status)) {
      watching.current = false;
      refresh();
      return;
    }
    return whenVisible(() => set((v) => v + 1), 1200);
  }, [o, revision, tick, error]);
  const canceling = sent || o?.payment === "canceling";
  const cancel = async () => {
    if (await write.run("/orders/" + id + "/cancel")) {
      prompt(false);
      watching.current = true;
      submitted(true);
      set((v) => v + 1);
    }
  };
  return (
    <Panel title={t("viewOrder")} drawer close={close}>
      {error ? (
        <Problem code={error} retry={() => set((v) => v + 1)} />
      ) : !o ? (
        <Loading />
      ) : (
        <article className="shop receipt">
          <Invoice o={o} />
          {o.paid_at &&
            createPortal(
              <article className="shop receipt printed-copy">
                <Invoice o={o} />
              </article>,
              document.body,
            )}
          {canceling && o.status === "pending" && (
            <p role="status">{t("canceling")}</p>
          )}
          <div className="buttons">
            {!write.busy &&
              o.payment !== "canceling" &&
              (!sent || o.status !== "pending") &&
              ["pending", "processing", "paid", "review", "refunding"].includes(
                o.status,
              ) && (
                <Link className="primary" to={"/payment/" + id}>
                  {t(o.status === "pending" ? "resume" : "track")}
                </Link>
              )}
            {o.status === "pending" && !canceling && (
              <button
                className="secondary"
                disabled={write.busy}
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
  const [retry, again] = useState(0);
  const path = ledger ? "/wallet/ledger?kind=" : "/orders?status=";
  const { data, error } = useData<(Entry | Order)[]>(
    path + filter + "&offset=" + offset,
    rev + retry,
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
        <Problem code={error} retry={() => again((n) => n + 1)} />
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
  if (error) return <Problem code={error} retry={() => update((v) => v + 1)} />;
  if (!w) return <Loading />;
  const close = () => set(ledger ? { tab: "ledger" } : {}, { replace: true });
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
          onClick={() =>
            set(ledger ? { tab: "ledger", fund: "1" } : { fund: "1" })
          }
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
        <Detail
          key={order}
          id={order}
          close={close}
          refresh={() => update((v) => v + 1)}
        />
      )}
    </section>
  );
}
