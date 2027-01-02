import { useState } from "react";
import { txt as t } from "../locale";
import { Button } from "../ui/button";
import { canPick, extraBinding, ingredients } from "./Distribution";
import type { Health, Spec, Source } from "./model";

export function Bindings({
  spec,
  health,
  available,
  pick,
  modify,
}: {
  spec: Spec;
  health?: Health;
  available: Source[];
  pick: (alias: string, source: Source, append?: boolean) => void;
  modify: (v: Partial<Spec>) => void;
}) {
  const [next, edit] = useState("");
  const d = spec.distribution;
  if (!d) return null;
  const existing = Object.values(d.aliases);
  const pending = new Set(health?.restrictedInputs?.map((x) => x.alias));
  function choose(alias: string, disabled = false, append = false) {
    const dns = d?.dns.some((path) => d.aliases[path] === alias) ?? false;
    const options = available.filter((s) => canPick(s, dns));
    return (
      <select
        value=""
        aria-label={
          (append ? t("并入", "Combine") : t("改绑", "Rebind")) + " " + alias
        }
        disabled={disabled}
        onChange={(e) => {
          const source = options.find((x) => x.id === Number(e.target.value));
          if (source) pick(alias, source, append);
        }}
      >
        <option disabled value="">
          {t("选择已同步的独立列表…", "Choose a synced list…")}
        </option>
        {options.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    );
  }
  return (
    <details>
      <summary>
        {t("逐项改绑已获权的材料", "Replace with authorized inputs")}
      </summary>
      <p>
        {t(
          "改绑会固定所选文件摘要并改变实际匹配。请在保存前核对预览。",
          "Rebinding pins the file digest and changes matching. Check the preview before saving.",
        )}
      </p>
      {[...existing]
        .sort((a, b) => Number(pending.has(b)) - Number(pending.has(a)))
        .map((alias) => (
          <div className="rt-bar" key={alias}>
            <code>
              {alias} {pending.has(alias) ? t("· 待核权", "· Review") : ""}
            </code>
            {choose(alias)}
            <details style={{ width: "100%" }}>
              <summary>
                {t("合并其他输入", "Combine other inputs")} ·{" "}
                {d.combine?.[alias]?.length ?? 0}
              </summary>
              {(d.combine?.[alias] ?? []).map((entry, i, list) => (
                <div key={entry.sourceId + "-" + entry.path} className="rt-bar">
                  <span>
                    {available.find((s) => s.id === entry.sourceId)?.name ??
                      "#" + entry.sourceId}
                  </span>
                  <code>{entry.path}</code>
                  {!d.dns.some((path) => d.aliases[path] === alias) &&
                    d.aliases[d.profile.ads] !== alias && (
                      <label>
                        <input
                          type="checkbox"
                          checked={!!entry.inline}
                          onChange={(e) => {
                            const next = [...list];
                            next[i] = { ...entry, inline: e.target.checked };
                            modify(ingredients(spec, alias, next));
                          }}
                        />
                        {t(
                          "仅作内联 IP 条件（不解析）",
                          "Inline IP conditions only (no DNS)",
                        )}
                      </label>
                    )}
                  <Button
                    variant="ghost"
                    disabled={!i}
                    onClick={() => {
                      const next = [...list];
                      [next[i - 1], next[i]] = [next[i], next[i - 1]];
                      modify(ingredients(spec, alias, next));
                    }}
                  >
                    {t("上移", "Up")}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      modify(
                        ingredients(
                          spec,
                          alias,
                          list.filter((_, j) => i !== j),
                        ),
                      )
                    }
                  >
                    {t("移除输入", "Remove input")}
                  </Button>
                </div>
              ))}
              {choose(alias, false, true)}
            </details>
          </div>
        ))}
      {spec.client === "mihomo" && (
        <>
          <h3>{t("额外提供方", "Additional providers")}</h3>
          {Object.entries(d.extra).map(([alias, x]) => (
            <div className="rt-bar" key={alias}>
              <code>
                {alias} ·{" "}
                {typeof x === "string" ? x : "#" + x.sourceId + " / " + x.path}
              </code>
              {choose(alias)}
              <Button
                variant="ghost"
                aria-label={t("移除", "Remove") + " " + alias}
                onClick={() => modify(extraBinding(spec, alias))}
              >
                {t("移除", "Remove")}
              </Button>
            </div>
          ))}
          <div className="rt-bar">
            <input
              aria-label={t("新增提供方别名", "New provider alias")}
              placeholder={t("新增提供方别名", "New provider alias")}
              value={next}
              onChange={(e) => edit(e.target.value)}
            />
            {choose(
              next,
              !/^[a-zA-Z0-9_@!-][a-zA-Z0-9_.@!-]{0,239}$/.test(next) ||
                existing.includes(next) ||
                Object.hasOwn(d.extra, next) ||
                Object.keys(d.extra).length >= 64,
            )}
          </div>
        </>
      )}
    </details>
  );
}
