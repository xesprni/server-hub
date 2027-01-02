import { canPick } from "./Distribution";
import { targets, nameOf, initialTarget, chooseTarget } from "./groups/schema";
import { useState } from "react";
import { Layers, Plus, Settings2 } from "lucide-react";
import { Button } from "../ui/button";
import { txt as t } from "../locale";

import { labels, type Definition, type Spec, type Store } from "./model";
import { Badge, Order, Panel, shift, useWork } from "./Common";

const title = (code: string) => code;
export function Projects({
  spec,
  modify,
  store,
}: {
  spec: Spec;
  modify: (s: Partial<Spec>) => void;
  store: Store;
}) {
  const { notice, busy, run } = useWork();
  const [edit, select] = useState<number>();
  const [query, search] = useState("");
  const options = store.sources.items.filter(
    (s) =>
      s.origin.adapter === "v2fly" &&
      (s.id === spec.projectSource || canPick(s)) &&
      spec.sources.some((sel) => sel.id === s.id),
  );
  const library = spec.definitions || [];
  const name = t(
    "项目定义与客户端适配",
    "Project definitions and client support",
  );
  const update = (index: number, fields: Partial<Definition>) =>
    modify({
      definitions: library.map((d, j) =>
        j === index ? { ...d, ...fields } : d,
      ),
    });
  return (
    <details className="rt-projects">
      <summary>
        {name} · {library.filter((d) => d.enabled).length} / {library.length}
      </summary>
      <div className="rt-stack">
        <small>
          {t(
            "这些定义保存在方案内。服务清单直接取自已选 V2Fly 版本；组内引用会展开成员，即使该成员未单独作为顶层规则启用。",
            "Definitions live in the plan. Lists come from the selected V2Fly revision. Groups expand their members independently of top-level switches.",
          )}
        </small>
        <div className="rt-actions">
          <label className="rt-check">
            <input
              type="checkbox"
              disabled={!spec.profile?.exceptions.length}
              checked={!!spec.telemetry}
              onChange={(e) => modify({ telemetry: e.target.checked })}
            />
            {t(
              "精确遥测例外与 UDP 防护",
              "Exact telemetry exceptions and UDP protection",
            )}
          </label>
          <label className="rt-check">
            <input
              type="checkbox"
              disabled={!!spec.policy || !spec.profile}
              checked={!!spec.template}
              onChange={(e) => modify({ template: e.target.checked })}
            />
            {t("隐私与兼容策略模板", "Privacy and compatibility policy")}
          </label>
        </div>
        <label className="rt-check">
          <input
            type="checkbox"
            disabled={!!spec.policy || !spec.profile}
            checked={!!spec.variants}
            onChange={(e) => modify({ variants: e.target.checked })}
          />
          {t(
            "按导入模板继承增补、筛选和分离 IP",
            "Apply inheritance, filtering and IP handling from the imported template",
          )}
        </label>
        {spec.variants && (
          <small>
            {t(
              "变体按绑定的原始版本派生。",
              "Variants use bound source revisions.",
            )}
          </small>
        )}
        {spec.client === "shadowrocket" && (
          <label className="rt-check">
            <input
              type="checkbox"
              checked={!!spec.terminalCoverage}
              onChange={(e) => modify({ terminalCoverage: e.target.checked })}
            />
            {t(
              "最后一组与兜底相同时，由终结规则覆盖剩余正则（只用于合并配置）",
              "Let a matching final policy cover remaining regex in the last set (merged configuration only)",
            )}
          </label>
        )}
        {!options.length ? (
          <p className="rt-alert">
            {t(
              "请先将已验证的 V2Fly 来源加入组合。",
              "Select a verified V2Fly source in this plan first.",
            )}
          </p>
        ) : (
          <>
            <label>
              {t(
                "项目定义关联的直接来源",
                "Direct source for project definitions",
              )}
              <select
                disabled={!!spec.policy}
                value={spec.projectSource || ""}
                onChange={(e) =>
                  modify({ projectSource: Number(e.target.value) })
                }
              >
                <option disabled value="">
                  {t("选择版本", "Choose a source")}
                </option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} · {o.summary.commit.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            {!library.length ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  run(async () =>
                    modify({
                      projectSource:
                        options.find((s) => s.id === spec.projectSource)?.id ??
                        options[0].id,
                      definitions: [
                        {
                          code: "custom",
                          target: initialTarget(spec),
                          enabled: false,
                          path: "",
                          members: [],
                          extra: [],
                          select: [],
                        },
                      ],
                    }),
                  )
                }
              >
                <Plus />
                {t("新建自有定义", "New custom definition")}
              </Button>
            ) : (
              <>
                <input
                  aria-label={t("搜索项目定义", "Find definitions")}
                  placeholder={t("搜索项目定义", "Find definitions")}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {library.map(
                  (d, i) =>
                    title(d.code)
                      .toLocaleLowerCase()
                      .includes(query.toLocaleLowerCase()) && (
                      <div className="rt-bar rt-ranked" key={d.code}>
                        <div className="rt-actions">
                          {!spec.policy && (
                            <Order
                              index={i}
                              count={library.length}
                              move={(delta) =>
                                modify({
                                  definitions: shift(library, i, delta),
                                })
                              }
                            />
                          )}
                          <input
                            disabled={!!spec.policy}
                            type="checkbox"
                            aria-label={title(d.code)}
                            checked={d.enabled}
                            onChange={(e) =>
                              update(i, { enabled: e.target.checked })
                            }
                          />
                          <b>{title(d.code)}</b>
                          {d.members.length > 0 && (
                            <Badge>{t("组合", "Collection")}</Badge>
                          )}
                        </div>
                        <div className="rt-actions">
                          <span>
                            {d.target ? nameOf(spec, d.target) : chooseTarget()}
                          </span>
                          <Button variant="outline" onClick={() => select(i)}>
                            <Settings2 />
                            {t("调整", "Edit")}
                          </Button>
                        </div>
                      </div>
                    ),
                )}
              </>
            )}
          </>
        )}
        {notice}
      </div>
      {edit !== undefined && library[edit] && (
        <DefinitionEditor
          spec={spec}
          current={library[edit]}
          close={() => select(undefined)}
          save={(d) => {
            update(edit, d);
            select(undefined);
          }}
          all={library}
        />
      )}
    </details>
  );
}

function DefinitionEditor({
  spec,
  current,
  close,
  save,
  all,
}: {
  spec: Spec;
  current: Definition;
  close: () => void;
  save: (d: Definition) => void;
  all: Definition[];
}) {
  const [d, set] = useState(current);
  const [extra, write] = useState(d.extra.join("\n")),
    [selection, choose] = useState(d.select.join("\n"));
  const lines = (s: string) =>
    s
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
  return (
    <Panel close={close} title={title(d.code)}>
      <label>
        {t("原生文件（相对路径）", "Source file (relative path)")}
        <input
          value={d.path}
          onChange={(e) => set({ ...d, path: e.target.value })}
        />
      </label>
      <label>
        {t(
          "仅选这些条件，留空使用整份文件",
          "Match only these conditions, or leave blank for the full set",
        )}
        <textarea
          rows={4}
          value={selection}
          onChange={(e) => choose(e.target.value)}
          placeholder="DOMAIN-SUFFIX,example.org"
        />
      </label>
      <label>
        {t("独立增补，每行一条", "Additional conditions, one per line")}
        <textarea
          rows={5}
          value={extra}
          onChange={(e) => write(e.target.value)}
          placeholder="DOMAIN,login.example.org"
        />
      </label>
      <label>
        {t("目标策略", "Destination")}
        <select
          value={d.target}
          onChange={(e) => set({ ...d, target: e.target.value })}
        >
          {!d.target && (
            <option disabled value="">
              {chooseTarget()}
            </option>
          )}
          {targets(spec).map((k) => (
            <option value={k} key={k}>
              {nameOf(spec, k)}
            </option>
          ))}
        </select>
      </label>
      <details>
        <summary>
          <Layers size={14} /> {t("组合成员", "Members")} · {d.members.length}
        </summary>
        {all
          .filter((x) => x.code !== d.code)
          .map((x) => (
            <label className="rt-check" key={x.code}>
              <input
                type="checkbox"
                checked={d.members.includes(x.code)}
                onChange={(e) =>
                  set({
                    ...d,
                    members: e.target.checked
                      ? [...d.members, x.code]
                      : d.members.filter((k) => k !== x.code),
                  })
                }
              />
              {title(x.code)}
            </label>
          ))}
      </details>
      <Button
        disabled={!targets(spec).includes(d.target)}
        onClick={() =>
          save({ ...d, extra: lines(extra), select: lines(selection) })
        }
      >
        {t("应用到草稿", "Apply to draft")}
      </Button>
    </Panel>
  );
}
