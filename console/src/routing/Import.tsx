import { canPick } from "./Distribution";
import { useRef, useState } from "react";
import { txt as t } from "../locale";
import { Button } from "../ui/button";
import { useWork } from "./Common";
import type { Spec, Source } from "./model";
import { routing } from "./transport";

type FileData = { payload: Spec; sha256: string; schema: number };
export function Import({
  group,
  available,
  spec,
  modify,
}: {
  group: string;
  available: Source[];
  spec: Spec;
  modify: (s: Partial<Spec>) => void;
}) {
  const [pack, set] = useState<FileData>();
  const [expected, verify] = useState("");
  const [bindings, select] = useState<number[]>([]);
  const [confirmed, confirm] = useState(false);
  const { busy, run, notice } = useWork();
  const active = useRef(spec);
  active.current = spec;
  const input = pack?.payload;
  const choices = (i: number) =>
    available.filter(
      (s) =>
        canPick(s) &&
        (!s.summary.permittedFiles ||
          (Array.isArray(input?.sources[i]?.items) &&
            input.sources[i].items.every(
              (item) =>
                !item?.enabled || s.summary.permittedFiles?.includes(item.path),
            ))) &&
        (!input?.policy ||
          s.origin.adapter ===
            (input.projectSource === input.sources[i].id ? "v2fly" : "meta")),
    );
  return (
    <details className="rt-box rt-stack-sm">
      <summary>{t("从本机导入方案模板", "Import a local template")}</summary>
      <small>
        {t(
          "文件仅作为草稿。请独立核验来源、许可和 SHA-256，再选择授权来源。",
          "Check the origin, license and SHA-256 independently. Bind authorized sources to import a draft.",
        )}
      </small>
      <label className="btn btn-secondary template-file">
        {t("选择本机模板", "Choose local template")}
        <input
          className="sr-only"
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            set(undefined);
            verify("");
            confirm(false);
            select([]);
            if (file)
              run(async () => {
                if (file.size > 384 * 1024) throw Error();
                const doc = JSON.parse(await file.text());
                if (
                  doc?.schema !== 1 ||
                  !Array.isArray(doc.payload?.sources) ||
                  doc.payload.sources.length > 12 ||
                  !doc.payload.sources.every(
                    (v: unknown) => v && typeof v === "object",
                  ) ||
                  typeof doc.sha256 !== "string"
                )
                  throw Error();
                set(doc);
              });
          }}
        />
      </label>
      {pack && input && (
        <>
          {spec.profile && (
            <small>
              {t(
                "相同模板会保留编辑并重置确认。其他模板将替换组合与来源。",
                "Reimporting the same template keeps edits and clears approvals. A different template replaces the composition and sources.",
              )}
            </small>
          )}
          <code>
            {String(input.profile?.source)} · {String(input.profile?.revision)}{" "}
            · {String(input.profile?.license)}
          </code>
          <label>
            {t("独立获取的内容摘要", "Independently verified payload SHA-256")}
            <input
              value={expected}
              onChange={(e) => {
                verify(e.target.value.trim());
                confirm(false);
              }}
            />
          </label>
          {input.sources.map((s, i) => (
            <label key={i}>
              {input.policy
                ? s.id === input.projectSource
                  ? "V2Fly"
                  : "MetaCubeX"
                : t("来源", "Source") + " " + (i + 1)}
              <select
                value={bindings[i] || ""}
                onChange={(e) => {
                  const b = [...bindings];
                  b[i] = Number(e.target.value);
                  select(b);
                  confirm(false);
                }}
              >
                <option value="" disabled>
                  {t("选择来源与版本", "Choose source and revision")}
                </option>
                {choices(i).map((v) => (
                  <option value={v.id} key={v.id}>
                    {v.name} · {v.summary.commit.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="rt-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => confirm(e.target.checked)}
            />
            {t(
              "我已核实本次导入的授权和来源",
              "I verified the origin and permission to import",
            )}
          </label>
          <Button
            disabled={
              busy ||
              !confirmed ||
              !group ||
              input.client !== spec.client ||
              !/^[a-f0-9]{64}$/.test(expected) ||
              !input.sources.every((_, i) =>
                choices(i).some((s) => s.id === bindings[i]),
              )
            }
            onClick={() =>
              run(async () => {
                const next = await routing.import(
                  group,
                  pack,
                  expected,
                  bindings,
                );
                if (active.current !== spec) return;
                if (
                  spec.profile?.digest &&
                  spec.profile.digest === next.profile?.digest
                ) {
                  modify({
                    profile: next.profile,
                    importReceipt: next.importReceipt,
                    accepted: "",
                    policy: spec.policy
                      ? { ...spec.policy, excluded: [] }
                      : undefined,
                    conversions: {},
                    resolutions: "",
                  });
                  return;
                }
                modify({
                  ...next,
                  rules: [...spec.rules, ...next.rules],
                  additions: [...spec.additions, ...next.additions],
                });
              })
            }
          >
            {t("导入到草稿", "Import as draft")}
          </Button>
          {input.client !== spec.client && (
            <p className="rt-alert">
              {t(
                "请先选择与文件匹配的客户端。",
                "Select the client matching the file.",
              )}
            </p>
          )}
        </>
      )}
      {notice}
    </details>
  );
}
