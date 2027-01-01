import { useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Button } from "../ui/button";
import { Drawer, Save, Status } from "./Shared";
import { useList, useWrite, type Customer } from "./useCommerce";
const languageNames: Record<string, string> = {
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
  en: "English",
  ja: "日本語",
  ko: "한국어",
  ru: "Русский",
};
const languages = Object.keys(languageNames);
type Copy = Record<string, { title: string; body: string }>;
type Notice = {
  id: string;
  revision: number;
  translations: Copy;
  published: boolean;
};
function translations(form: FormData) {
  return Object.fromEntries(
    languages.map((lang) => [
      lang,
      {
        title: String(form.get(lang + "-title")).trim(),
        body: String(form.get(lang + "-body")).trim(),
      },
    ]),
  );
}
function TranslationFields({ copy }: { copy?: Copy }) {
  return (
    <>
      {languages.map((lang) => (
        <fieldset key={lang}>
          <legend>
            {languageNames[lang]} ({lang})
          </legend>
          <label>
            {txt("标题", "Title")}
            <input
              name={lang + "-title"}
              defaultValue={copy?.[lang]?.title}
              maxLength={100}
              required
            />
          </label>
          <label>
            {txt("正文", "Message")}
            <textarea
              name={lang + "-body"}
              defaultValue={copy?.[lang]?.body}
              rows={3}
              maxLength={1200}
              required
            />
          </label>
        </fieldset>
      ))}
    </>
  );
}
export function Direct({
  customer,
  done,
}: {
  customer: Customer;
  done: () => void;
}) {
  const [action, select] = useState(""),
    save = useWrite(done);
  return (
    <form
      data-direct
      onSubmit={(e) => {
        e.preventDefault();
        void save.submit(
          e.currentTarget,
          "customers/" + customer.id + "/notify",
          (f) => ({
            expected: customer.revision,
            translations: translations(f),
            action,
            target_id: action ? String(f.get("target_id")).trim() : undefined,
          }),
        );
      }}
    >
      <label>
        {txt("站内操作", "Destination")}
        <select value={action} onChange={(e) => select(e.target.value)}>
          <option value="">{txt("无", "None")}</option>
          <option value="order">{txt("订单详情", "Order details")}</option>
          <option value="service">{txt("管理服务", "Manage service")}</option>
          <option value="renew">{txt("前往续费", "Renew")}</option>
        </select>
      </label>
      {action && (
        <label key={action}>
          {action === "order"
            ? txt("客户订单编号", "Customer order ID")
            : txt("客户服务编号", "Customer service ID")}
          <input name="target_id" required pattern="[a-f0-9\-]{36}" />
        </label>
      )}
      <TranslationFields />
      <Save {...save} label={txt("发送给该客户", "Notify this customer")} />
    </form>
  );
}
function Editor({
  notice,
  close,
  done,
}: {
  notice?: Notice;
  close: () => void;
  done: () => void;
}) {
  const { can } = useAccess(),
    save = useWrite(done);
  const [mode, set] = useState(notice ? "" : "edit");
  const names: Record<string, string> = {
    edit: txt("保存草稿", "Save draft"),
    publish: txt("上架并广播给全部客户", "Publish to all customers"),
    withdraw: txt("下线公告", "Withdraw"),
  };
  const choices = notice?.published ? ["withdraw"] : ["edit", "publish"];
  return (
    <Drawer
      close={close}
      title={
        notice
          ? txt("公告详情", "Announcement")
          : txt("新建公告", "New announcement")
      }
    >
      {notice && (
        <div className="actions">
          {choices
            .filter((k) =>
              can(
                "commerce.products." +
                  (
                    {
                      edit: "announce",
                      publish: "broadcast",
                      withdraw: "withdraw",
                    } as Record<string, string>
                  )[k],
              ),
            )
            .map((k) => (
              <Button
                key={k}
                variant="outline"
                data-notice-action={k}
                onClick={() => {
                  if (save.reset()) set(k);
                }}
              >
                {names[k]}
              </Button>
            ))}
        </div>
      )}
      {mode !== "edit" &&
        notice &&
        languages.map((lang) => (
          <fieldset key={lang}>
            <legend>
              {languageNames[lang]} ({lang})
            </legend>
            <strong>{notice.translations?.[lang]?.title}</strong>
            <p style={{ whiteSpace: "pre-wrap" }}>
              {notice.translations?.[lang]?.body}
            </p>
          </fieldset>
        ))}
      {mode && (
        <form
          key={mode}
          onSubmit={(e) => {
            e.preventDefault();
            const path = "announcements" + (notice ? "/" + notice.id : "");
            void save.submit(
              e.currentTarget,
              path + (mode === "edit" ? "" : "/" + mode),
              (f) => ({
                expected: notice?.revision ?? 0,
                ...(mode === "edit" ? { translations: translations(f) } : {}),
              }),
              notice && mode === "edit" ? "PUT" : "POST",
            );
          }}
        >
          {mode === "edit" && <TranslationFields copy={notice?.translations} />}
          <Save {...save} label={names[mode]} danger={mode !== "edit"} />
        </form>
      )}
    </Drawer>
  );
}
export function Notices({ refreshAt }: { refreshAt: number }) {
  const { can } = useAccess(),
    [selection, open] = useState<Notice | null>(),
    [offset, page] = useState(0),
    [version, bump] = useState(0);
  const { data, error } = useList<Notice[]>(
    "announcements?limit=21&offset=" + offset,
    refreshAt,
    version,
  );
  return (
    <section className="commerce-subview">
      <div className="line">
        <h2>{txt("多语言公告", "Multilingual announcements")}</h2>
        {can("commerce.products.announce") && (
          <Button onClick={() => open(null)}>
            <Plus />
            {txt("新建公告", "New announcement")}
          </Button>
        )}
      </div>
      {!data ? (
        <Status error={error} />
      ) : (
        <div className="table-card">
          {data.slice(0, 20).map((item) => (
            <button
              key={item.id}
              className="commerce-row"
              data-notice={item.id}
              onClick={() => open(item)}
            >
              <strong>
                {item.translations?.[txt("zh-CN", "en")]?.title ??
                  item.translations?.en?.title ??
                  "—"}
              </strong>
              <span>{txt("六种语言", "Six languages")}</span>
              <span>#{item.revision}</span>
              <span className="line">
                {item.published
                  ? txt("已发布", "Published")
                  : txt("草稿", "Draft")}
                <ChevronRight size={14} />
              </span>
            </button>
          ))}
          {(offset > 0 || data.length > 20) && (
            <div className="actions">
              <Button
                data-notices-newer
                variant="outline"
                disabled={!offset}
                onClick={() => page(offset - 20)}
              >
                {txt("上一页", "Previous")}
              </Button>
              <Button
                data-notices-older
                variant="outline"
                disabled={data.length <= 20}
                onClick={() => page(offset + 20)}
              >
                {txt("下一页", "Next")}
              </Button>
            </div>
          )}
          {!data.length && (
            <p className="commerce-empty">
              {txt("暂无公告", "No announcements")}
            </p>
          )}
        </div>
      )}
      {selection !== undefined && (
        <Editor
          notice={selection ?? undefined}
          close={() => open(undefined)}
          done={() => {
            open(undefined);
            if (!selection) page(0);
            bump((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
