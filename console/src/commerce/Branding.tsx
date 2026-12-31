import { useState } from "react";
import { txt } from "../locale";
import { Button } from "../ui/button";
import { useAccess } from "../shell/Access";
import {
  languages,
  mandatory,
  useList,
  useWrite,
  type Brands,
  type Brand,
} from "./useCommerce";
import { Drawer, Save, Status } from "./Shared";
function Emblem({ data }: { data: Brand }) {
  return (
    <div className="commerce-preview">
      <svg width="32" height="32" viewBox="0 0 30 30">
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="1.95"
          strokeLinecap="round"
          strokeLinejoin="round"
          d={data.logo}
        />
      </svg>
      <div>
        <strong>{data.name}</strong>
        {Object.entries(data.slogans).map(([k, v]) => (
          <small key={k}>
            {k} · {v}
          </small>
        ))}
      </div>
    </div>
  );
}
type Action = {
  type: "edit" | "publish" | "rollback";
  id: string;
  revision?: number;
};
export function Branding({ refreshAt }: { refreshAt: number }) {
  const { can, me } = useAccess();
  const [reload, bump] = useState(0),
    [action, open] = useState<Action>();
  const { data, error } = useList<Brands>("brand", refreshAt + reload);
  const write = useWrite(() => {
    open(undefined);
    bump((n) => n + 1);
  });
  if (!data) return <Status error={error} />;
  const { history, versions, revision: expected } = data;
  const version = (id: string) => versions.find((x) => x.id === id)!.config;
  const active = version(history[0].id);
  const edit = action?.type === "edit";
  const label = edit
    ? txt("提交复核", "Submit for review")
    : action?.type === "publish"
      ? txt("确认发布", "Confirm publish")
      : txt("确认回滚", "Confirm rollback");
  return (
    <>
      <div className="line">
        <h2>
          {txt("当前发布", "Published")} · #{expected}
        </h2>
        {can("commerce.brand.write") && (
          <Button onClick={() => open({ type: "edit", id: history[0].id })}>
            {txt("编辑品牌", "Edit branding")}
          </Button>
        )}
      </div>
      <section className="panel">
        <Emblem data={active} />
        <dl className="commerce-columns">
          {(["mail", "receipt", "prefix"] as const).map((k, i) => (
            <div key={k}>
              <dt>
                {
                  [
                    txt("邮件显示名", "Email sender"),
                    txt("收据抬头", "Receipt"),
                    txt("订阅前缀", "Profile prefix"),
                  ][i]
                }
              </dt>
              <dd>{active[k] || active.name}</dd>
              <small>
                {active[k]
                  ? txt("独立设置", "Custom")
                  : txt("跟随站点名称", "Inherits site name")}
              </small>
            </div>
          ))}
        </dl>
      </section>
      {versions
        .filter((v) => v.expected === expected)
        .map((v) => (
          <section className="panel" key={v.id}>
            <h3>
              {txt("待复核", "Pending review")} · {v.author}
            </h3>
            <Emblem data={v.config} />
            {v.author === me?.name ? (
              <p>
                {txt(
                  "等待另一名运营人员复核。",
                  "Another operator must publish this revision.",
                )}
              </p>
            ) : (
              can("commerce.brand.publish") && (
                <Button onClick={() => open({ type: "publish", id: v.id })}>
                  {txt("复核发布", "Review and publish")}
                </Button>
              )
            )}
          </section>
        ))}
      <h2>{txt("发布历史", "Publication history")}</h2>
      <div className="table-card">
        {history.map((h) => (
          <div key={h.revision} className="commerce-row">
            <strong>
              #{h.revision} · {version(h.id).name}
            </strong>
            <span>{h.publisher}</span>
            <small>
              {new Date(h.at).toLocaleString()}
              {h.rollback && " ↩ #" + h.rollback}
            </small>
            {can("commerce.brand.publish") && h.revision !== expected && (
              <Button
                variant="outline"
                onClick={() =>
                  open({ type: "rollback", id: h.id, revision: h.revision })
                }
              >
                {txt("回滚", "Revert")}
              </Button>
            )}
          </div>
        ))}
      </div>
      {action && (
        <Drawer close={() => open(undefined)} title={label}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void write.submit(
                e.currentTarget,
                edit
                  ? "brand/versions"
                  : action.type === "publish"
                    ? "brand/versions/" + action.id + "/publish"
                    : "brand/rollback",
                (f) => {
                  if (!edit)
                    return {
                      expected,
                      resource: action.id,
                      revision: action.revision,
                    };
                  const slogans = { ...active.slogans };
                  for (const tag of languages) {
                    const s = String(f.get(tag)).trim();
                    if (s) slogans[tag] = s;
                    else delete slogans[tag];
                  }
                  const fields = Object.fromEntries(
                    ["name", "logo", "mail", "receipt", "prefix"].map((k) => [
                      k,
                      String(f.get(k)).trim(),
                    ]),
                  );
                  return { expected, config: { ...fields, slogans } };
                },
              );
            }}
          >
            {edit ? (
              <>
                <label>
                  {txt("站点名称", "Site name")}
                  <input
                    name="name"
                    required
                    maxLength={40}
                    defaultValue={active.name}
                  />
                </label>
                <label>
                  {txt("标识路径 · 30 × 30 SVG", "Logo path · 30 × 30 SVG")}
                  <textarea
                    name="logo"
                    maxLength={1024}
                    required
                    defaultValue={active.logo}
                  />
                </label>
                {languages.map((tag) => (
                  <label key={tag}>
                    {txt("标语", "Slogan")} · {tag}
                    <input
                      name={tag}
                      maxLength={96}
                      required={mandatory(tag)}
                      defaultValue={active.slogans[tag]}
                    />
                  </label>
                ))}
                <h3>
                  {txt(
                    "留空跟随站点名称",
                    "Leave blank to inherit the site name",
                  )}
                </h3>
              </>
            ) : (
              <Emblem data={version(action.id)} />
            )}
            {(["mail", "receipt", "prefix"] as const).map((k, i) => (
              <label key={k}>
                {
                  [
                    txt("邮件显示名", "Email sender"),
                    txt("收据抬头", "Receipt heading"),
                    txt("订阅前缀", "Subscription prefix"),
                  ][i]
                }
                <input
                  name={k}
                  readOnly={!edit}
                  maxLength={60}
                  defaultValue={version(action.id)[k]}
                  placeholder={version(action.id).name}
                />
              </label>
            ))}
            <Save label={label} {...write} />
          </form>
        </Drawer>
      )}
    </>
  );
}
