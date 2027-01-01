import { useParams, Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { CircleCheck, Clock3, TriangleAlert } from "lucide-react";
import { useI18n } from "../i18n";
import { useWrite, type Order } from "../hooks/shop";
import { useData } from "../hooks/useData";
import { Loading, Problem } from "../ui/Boundary";
import { Amount, CopyValue, Tag } from "./Shared";
function Crypto({ order }: { order: Order }) {
  const { t } = useI18n(),
    [clock, update] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const remaining = Math.max(
    0,
    Math.ceil((Date.parse(order.quote_until) - clock) / 1000),
  );
  const { address, uri, atoms, decimals } = order.quote;
  if (!address || !uri || !atoms || !decimals) return null;
  const value = atoms.padStart(decimals + 1, "0");
  return (
    <div className="coin-pay">
      <span>
        {t("locked")}{" "}
        <b>
          {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}
        </b>
      </span>
      {remaining > 0 && (
        <>
          <QRCodeSVG
            className="code-box"
            value={uri}
            size={172}
            marginSize={3}
            title={t("payCode")}
          />
          <strong dir="ltr">
            {value.slice(0, -decimals)}.
            {value.slice(-decimals).replace(/0+$/, "") || "0"} {order.asset} ·{" "}
            {order.network}
          </strong>
          <CopyValue value={address} />
          <small>{t("exactChain")}</small>
        </>
      )}
    </div>
  );
}
function Instructions({ order: o }: { order: Order }) {
  const { t } = useI18n();
  if (o.channel === "crypto") return <Crypto order={o} />;
  if (o.channel === "wise" && o.quote.account)
    return (
      <div className="transfer">
        <strong>{t("reference")}</strong>
        <CopyValue value={o.reference} />
        <p>{o.quote.beneficiary}</p>
        <CopyValue value={o.quote.account} />
        <small>
          {o.quote.instructions} · {t("wiseTip")}
        </small>
      </div>
    );
  if (o.quote.url?.startsWith("https://checkout.stripe.com/"))
    return (
      <a className="primary" rel="noreferrer" href={o.quote.url}>
        {t("goCard")}
      </a>
    );
  return null;
}
function Sandbox({ o, refresh }: { o: Order; refresh: () => void }) {
  const { t } = useI18n(),
    { busy, run, error } = useWrite();
  const scenarios = [
    "success",
    ...(o.channel === "wise" ? ["manual"] : []),
    ...(o.channel === "crypto" ? ["confirming", "wrong_chain", "short"] : []),
    "failure",
    "timeout",
    "tamper",
    "replay",
    "late",
  ];
  return (
    <div className="simulation">
      <strong>{t("sandboxNotice")}</strong>
      <div className="buttons">
        {scenarios.map((s) => (
          <button
            key={s}
            data-scenario={s}
            disabled={busy}
            onClick={async () => {
              if (await run("/orders/" + o.id + "/resume", { scenario: s }))
                refresh();
            }}
          >
            {t("test_" + s)}
          </button>
        ))}
      </div>
      {o.note === "invalid_signature" && (
        <p role="status">{t("invalidEvent")}</p>
      )}
      {error && <p role="alert">{t(error)}</p>}
    </div>
  );
}
export default function Payment() {
  const { id } = useParams(),
    { t } = useI18n();
  const [tick, set] = useState(0),
    { data: o, error, revision } = useData<Order>("/orders/" + id, tick);
  const final =
    o &&
    ["failed", "expired", "canceled", "fulfilled", "refunded"].includes(
      o.status,
    );
  useEffect(() => {
    if (!o || final || error || revision !== tick) return;
    let n = 0;
    const poll = () => {
      if (document.hidden) n = window.setTimeout(poll, 1800);
      else set((v) => v + 1);
    };
    n = window.setTimeout(poll, 1800);
    return () => clearTimeout(n);
  }, [o, revision, tick, final, error]);
  if (error) return <Problem code={error} retry={() => set(tick + 1)} />;
  if (!o) return <Loading />;
  const ok = o.status === "fulfilled",
    pending = ["pending", "processing"].includes(o.status);
  const canceling = o.payment === "canceling";
  const Icon = ok
    ? CircleCheck
    : final || (o.status === "review" && o.channel !== "wise")
      ? TriangleAlert
      : Clock3;
  const review = o.channel === "wise" && o.status === "review";
  return (
    <section className="frame page-space shop">
      <div className="payment panel" data-state={o.status}>
        <Icon className="outcome" />
        <Tag status={o.status} />
        <h1 aria-live="polite">
          {t(
            canceling
              ? "canceling"
              : review
                ? "wiseReview"
                : o.payment === "confirming"
                  ? "confirming"
                  : "pay_" + o.status,
          )}
        </h1>
        <b className="pay-total">
          USD <Amount value={pending || review ? o.external : o.total} />
        </b>
        <p>{t(o.channel)}</p>
        {pending && !canceling && <Instructions order={o} />}
        {review && <CopyValue value={o.reference} />}
        {o.job === "alert" && <p>{t("fulfillAlert")}</p>}
        {o.sandbox &&
          (pending || review) &&
          !["queued", "creating", "canceling"].includes(o.payment) && (
            <Sandbox o={o} refresh={() => set(tick + 1)} />
          )}
        <div className="buttons">
          {ok && o.kind !== "topup" && (
            <Link className="primary" to="/services">
              {t("enter")}
            </Link>
          )}
          <Link className="secondary" to={"/finance?order=" + o.id}>
            {t("viewOrder")}
          </Link>
        </div>
      </div>
    </section>
  );
}
