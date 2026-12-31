import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Banknote,
  CreditCard,
  WalletCards,
  Bitcoin,
  CheckCircle2,
  ArrowLeft,
  ShieldCheck,
} from "lucide-react";
import { useData, type Offer } from "../hooks/useData";
import {
  useWrite,
  type Wallet,
  type Basket,
  type Channel,
} from "../hooks/shop";
import { Loading, Problem } from "../ui/Boundary";
import { useI18n } from "../i18n";
import { Amount, Items, Heading } from "./Shared";
type Bill = {
  kind: "purchase" | "renew" | "topup";
  total: string;
  details: Record<string, unknown>;
};
const icons = {
  stripe: CreditCard,
  crypto: Bitcoin,
  wise: Banknote,
  balance: WalletCards,
};
function Tender({ wallet, bill }: { wallet: Wallet; bill: Bill }) {
  const { t } = useI18n(),
    navigate = useNavigate(),
    write = useWrite();
  const total = BigInt(bill.total),
    funds = BigInt(wallet.available),
    topup = bill.kind === "topup";
  const channels = wallet.channels.filter(
    (c) => c.kind !== "balance" || (!topup && funds >= total),
  );
  const [choice, set] = useState(""),
    [mix, toggle] = useState(false),
    [token, choose] = useState(""),
    [chain, select] = useState("");
  const selected =
    channels.find((c) => c.kind === choice) ??
    channels.find((c) => c.kind === "stripe") ??
    channels[0];
  if (!selected) return <p>{t("unavailablePay")}</p>;
  const channel = selected.kind;
  const mixed =
    !topup &&
    funds > 0n &&
    channel !== "balance" &&
    wallet.channels.some((c) => c.kind === "balance");
  const share =
    channel === "balance"
      ? total
      : mixed && mix
        ? funds < total
          ? funds
          : total - 1n
        : 0n;
  const pairs = selected.pairs?.map((s) => s.split(":")) ?? [];
  const assets = Array.from(new Set(pairs.map((p) => p[0])));
  const asset = assets.includes(token) ? token : assets[0];
  const networks = pairs.filter((p) => p[0] === asset).map((p) => p[1]);
  const network = networks.includes(chain) ? chain : networks[0];
  const pay = async () => {
    const data = await write.run<{ id: string }>("/orders", {
      ...bill.details,
      kind: bill.kind,
      expected_total: bill.total,
      wallet: String(share),
      channel,
      ...(channel === "crypto" ? { asset, network } : {}),
    });
    if (data) navigate("/payment/" + data.id, { replace: true });
  };
  return (
    <div className="panel method">
      <h2>{t("method")}</h2>
      <div className="method-list">
        {channels.map((c: Channel) => {
          const Icon = icons[c.kind as keyof typeof icons];
          return (
            <button
              type="button"
              aria-pressed={c.kind === channel}
              data-channel={c.kind}
              key={c.kind}
              onClick={() => set(c.kind)}
            >
              <Icon />
              <span>{t(c.kind)}</span>
              {c.kind === channel && <CheckCircle2 />}
            </button>
          );
        })}
      </div>
      {mixed && total > 1n && (
        <label className="combine">
          <input
            type="checkbox"
            role="switch"
            checked={mix}
            onChange={(e) => toggle(e.target.checked)}
          />
          {t("combine")} <Amount value={wallet.available} />
        </label>
      )}
      {channel === "crypto" && (
        <div className="coins">
          {[
            [t("coin"), assets, asset, choose],
            [t("network"), networks, network, select],
          ].map(([label, options, value, action]) => (
            <label key={String(label)}>
              {String(label)}
              <select
                value={String(value)}
                onChange={(e) =>
                  (action as (s: string) => void)(e.target.value)
                }
              >
                {(options as string[]).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
      {share > 0n && (
        <div className="shop-row">
          <span>{t("walletUsed")}</span>
          <Amount value={String(share)} />
        </div>
      )}
      {share > 0n && share < total && (
        <div className="shop-row">
          <span>{t(channel)}</span>
          <Amount value={String(total - share)} />
        </div>
      )}
      <div className="shop-row due">
        <strong>{t("due")}</strong>
        <b>
          USD <Amount value={bill.total} />
        </b>
      </div>
      <button
        className="primary take"
        data-place
        disabled={write.busy}
        onClick={pay}
      >
        {write.busy
          ? t("working")
          : t(channel === "balance" ? "payBalance" : "place")}
      </button>
      {write.error && <p role="alert">{t(write.error)}</p>}
      <small className="secure-note">
        <ShieldCheck />
        {t(selected.sandbox ? "sandboxNotice" : "securePay")}
      </small>
    </div>
  );
}
export default function Checkout() {
  const [params] = useSearchParams(),
    { t, lang } = useI18n();
  const slug = params.get("slug"),
    sku = params.get("sku"),
    renew = params.get("renew"),
    fund = params.get("fund");
  const wallet = useData<Wallet>("/wallet");
  const basket = useData<Basket | Offer | Wallet>(
    fund
      ? "/wallet"
      : slug
        ? "/products/" + encodeURIComponent(slug) + "?lang=" + lang
        : "/cart",
  );
  if (wallet.error || basket.error)
    return <Problem code={wallet.error ?? basket.error} />;
  if (!wallet.data || !basket.data) return <Loading />;
  let bill: Bill, summary;
  if (fund && /^[1-9]\d{0,10}$/.test(fund)) {
    bill = { kind: "topup", total: fund, details: { minor: fund } };
    summary = (
      <div className="shop-row">
        <strong>{t("fund")}</strong>
        <Amount value={fund} />
      </div>
    );
  } else if (slug && "prices" in basket.data) {
    const product = basket.data,
      price = product.prices.find((p) => p.id === sku);
    if (!price) return <Problem code="STALE" />;
    bill = {
      kind: renew ? "renew" : "purchase",
      total: price.minor,
      details: {
        sku_id: price.id,
        quantity: 1,
        revision: product.revision,
        ...(renew ? { service_id: renew } : {}),
      },
    };
    summary = (
      <div className="shop-row">
        <div>
          <strong>{product.title}</strong>
          <small>
            {t("month", { n: price.months })} · {product.quota_gb} GB
          </small>
        </div>
        <Amount value={price.minor} />
      </div>
    );
  } else if (
    "items" in basket.data &&
    basket.data.items.length &&
    basket.data.items.every((i) => i.offer)
  ) {
    bill = {
      kind: "purchase",
      total: basket.data.total,
      details: { source: "cart", version: basket.data.version },
    };
    summary = <Items items={basket.data.items} />;
  } else
    return (
      <section className="notice">
        <h2>{t("cartEmpty")}</h2>
        <Link className="primary" to="/products">
          {t("explore")}
        </Link>
      </section>
    );
  return (
    <div className="frame page-space shop">
      <Link
        className="link"
        to={
          fund
            ? "/finance"
            : renew
              ? "/services"
              : slug
                ? "/products/" + slug
                : "/cart"
        }
      >
        <ArrowLeft className="forward" />
        {t(fund ? "finance" : renew ? "services" : slug ? "products" : "cart")}
      </Link>
      <Heading title={t("checkoutTitle")} />
      <div className="checkout-grid">
        <section className="panel">
          <h2>{t("kind_" + bill.kind)}</h2>
          {summary}
          <div className="shop-row due">
            <strong>{t("due")}</strong>
            <Amount value={bill.total} />
          </div>
          <p>{t("terms_" + bill.kind)}</p>
        </section>
        <Tender key={params.toString()} wallet={wallet.data} bill={bill} />
      </div>
    </div>
  );
}
