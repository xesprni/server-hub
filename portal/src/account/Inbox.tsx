import { useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, Bell, MailOpen } from "lucide-react";
import { type Letter, useInbox, destination } from "../hooks/inbox";
import { dateTime } from "../hooks/shop";
import { money, useI18n } from "../i18n";
import { Problem, Loading } from "../ui/Boundary";
import "./inbox.css";

function useCopy() {
  const { t, lang } = useI18n();
  return (m: Letter) => {
    if (m.template === "notice") return m.content[lang] ?? m.content.en;
    return {
      title: t(m.template),
      body: t(m.template + "Body", {
        date: m.content.expires_at ? dateTime(m.content.expires_at, lang) : "",
        amount: m.content.amount ? money(m.content.amount, lang) : "",
      }),
    };
  };
}
function Line({ m }: { m: Letter }) {
  const copy = useCopy(),
    { lang } = useI18n();
  return (
    <>
      <i aria-hidden="true" />
      <span>
        {copy(m).title}
        <small>{dateTime(m.created_at, lang)}</small>
      </span>
    </>
  );
}
export function BellCount() {
  const { data } = useInbox("all", 0, 5);
  return (
    <>
      <Bell />
      {!!data?.unread && (
        <b className="bell-count">{data.unread > 99 ? "99+" : data.unread}</b>
      )}
    </>
  );
}
export function Recent({ close }: { close: () => void }) {
  const { t } = useI18n(),
    { data, mark, fault, error, refresh } = useInbox("all", 0, 5);
  const [busy, set] = useState(false);
  if (error) return <Problem code={error} retry={refresh} />;
  if (!data) return <Loading />;
  return (
    <div className="recent-mail">
      {!data.items.length && <p>{t("messagesText")}</p>}
      {data.items.map((m) => (
        <Link
          className="mail-row"
          key={m.id}
          data-unread={!m.read}
          to={"/account?tab=inbox&message=" + m.id}
          onClick={close}
        >
          <Line m={m} />
        </Link>
      ))}
      {fault && <p role="alert">{t(fault)}</p>}
      <div className="buttons">
        <button
          className="link"
          disabled={busy || !data.unread}
          onClick={async () => {
            set(true);
            await mark();
            set(false);
          }}
        >
          {t("readAll")}
        </button>
        <Link className="secondary" to="/account?tab=inbox" onClick={close}>
          {t("showAll")}
        </Link>
      </div>
    </div>
  );
}
const filters = ["all", "unread", "system", "billing", "expiry", "security"];
export default function Inbox() {
  const { t, lang } = useI18n(),
    [q, nav] = useSearchParams(),
    copy = useCopy();
  const scope = q.get("filter") ?? "all",
    filter = filters.includes(scope) ? scope : "all";
  const offset = /^\d{1,7}$/.test(q.get("offset") ?? "")
    ? Number(q.get("offset"))
    : 0;
  const { data, mark, fault, error, refresh } = useInbox(filter, offset);
  const [picked, keep] = useState<Letter>();
  const id = q.get("message");
  const selected =
    data?.items.find((x) => x.id === id) ??
    (filter === "unread" && picked?.id === id ? picked : undefined);
  const base = { tab: "inbox", filter, offset: String(offset) };
  useEffect(() => {
    if (selected && !selected.read && !fault) {
      if (filter === "unread") keep({ ...selected, read: true });
      void mark(selected.id);
    }
  }, [selected?.id, selected?.read, fault, filter]);
  useEffect(() => {
    if (data && !data.items.length && offset && !id)
      nav(
        { ...base, offset: String(Math.max(0, offset - 20)) },
        { replace: true },
      );
  }, [data, offset, id]);
  const target = selected && destination(selected);
  return (
    <section className="inbox">
      <header>
        <h2>
          {t("messages")} · {data?.unread ?? 0}
        </h2>
        <button
          className="link"
          disabled={!data?.unread}
          onClick={() => mark()}
        >
          <MailOpen />
          {t("readAll")}
        </button>
      </header>
      <div className="mail-tabs">
        {filters.map((k) => (
          <button
            aria-pressed={k === filter}
            key={k}
            data-filter={k}
            onClick={() => {
              keep(undefined);
              nav({ tab: "inbox", filter: k });
            }}
          >
            {t(k === "security" ? "securityNews" : k === "all" ? "every" : k)}
          </button>
        ))}
      </div>
      {fault && (
        <p role="alert">
          {t(fault)}{" "}
          <button onClick={() => mark(selected?.id)}>{t("tryAgain")}</button>
        </p>
      )}
      {error ? (
        <Problem code={error} retry={refresh} />
      ) : !data ? (
        <Loading />
      ) : (
        <div className="inbox-pages" data-open={!!selected}>
          <div className="mail-list">
            {data.items.map((m) => (
              <button
                key={m.id}
                className="mail-row"
                aria-pressed={m.id === id}
                data-unread={!m.read}
                onClick={() => nav({ ...base, message: m.id })}
              >
                <Line m={m} />
              </button>
            ))}
            {!data.items.length && (
              <div className="notice">{t("messagesText")}</div>
            )}
            <div className="buttons">
              {offset > 0 && (
                <button
                  className="link"
                  onClick={() =>
                    nav({ ...base, offset: String(Math.max(0, offset - 20)) })
                  }
                >
                  {t("newer")}
                </button>
              )}
              {data.total > offset + 20 && (
                <button
                  className="link"
                  onClick={() => nav({ ...base, offset: String(offset + 20) })}
                >
                  {t("older")}
                </button>
              )}
            </div>
          </div>
          {selected ? (
            <article className="mail-panel panel">
              <button
                className="link mail-back"
                onClick={() => nav(base, { replace: true })}
              >
                {t("showAll")}
              </button>
              <small>{dateTime(selected.created_at, lang)}</small>
              <h2>{copy(selected).title}</h2>
              <p>{copy(selected).body}</p>
              {target && (
                <Link className="primary" to={target}>
                  {t(
                    selected.action === "order"
                      ? "goOrder"
                      : selected.action === "renew"
                        ? "goRenew"
                        : "goService",
                  )}
                  <ArrowUpRight className="forward" />
                </Link>
              )}
            </article>
          ) : (
            <div className="panel mail-placeholder">
              <MailOpen />
              <h2>{t("messages")}</h2>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
