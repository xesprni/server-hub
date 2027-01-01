import { Link } from "react-router-dom";
import {
  ShoppingBag,
  CircleUser,
  ArrowRight,
  Wallet,
  Layers,
  Inbox,
} from "lucide-react";
import { useI18n } from "../i18n";
import { usePortal } from "./session";
export function Empty({ area, done }: { area: string; done?: () => void }) {
  const { profile } = usePortal(),
    { t } = useI18n();
  const Icon =
    area === "cart"
      ? ShoppingBag
      : area === "finance"
        ? Wallet
        : area === "messages"
          ? Inbox
          : area === "account"
            ? CircleUser
            : Layers;
  const guest = !profile && area !== "notFound";
  const key = ["finance", "services", "cart"].includes(area)
    ? area + "Guest"
    : "signInText";
  return (
    <section className="notice">
      <div className="symbol">
        <Icon />
      </div>
      <h1>{t(area === "cart" && !guest ? "cartEmpty" : area)}</h1>
      {area !== "notFound" && <p>{t(guest ? key : area + "Text")}</p>}
      <div className="buttons">
        {guest && (
          <Link
            className="primary"
            to={"/auth?next=" + (area === "messages" ? "account" : area)}
            onClick={done}
          >
            {t("signin")}
          </Link>
        )}
        <Link
          className={guest ? "secondary" : "primary"}
          to="/products"
          onClick={done}
        >
          {t("explore")}
          <ArrowRight className="forward" />
        </Link>
      </div>
    </section>
  );
}
