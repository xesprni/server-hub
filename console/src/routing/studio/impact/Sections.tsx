import { Button as B } from "../../../ui/button";
import {
  type Form,
  Destination,
  Modes,
  Limit,
  Reveal,
  targetName,
  memberName,
} from "./Fields";
function Direct({ result, selection, update }: Form) {
  return (
    <Reveal show={result.needsConfirmation}>
      <label className="nx-check policy-confirm">
        <input
          type="checkbox"
          checked={!!selection.confirmed}
          onChange={(e) => update({ confirmed: e.target.checked })}
        />
        <span>
          确认直连（DIRECT） ·{" "}
          {result.direct > 0 ? "受影响的 " + result.direct + " 条规则" : ""}
          {result.finalChange === "DIRECT"
            ? (result.direct ? "和" : "") + "最终出口"
            : ""}
          {result.directParents > 0 &&
            (result.direct || result.finalChange === "DIRECT" ? "、" : "") +
              result.directParents +
              " 个父组的首选"}
          流量将不再经过代理。
        </span>
      </label>
    </Reveal>
  );
}
export function FinalSection(form: Form) {
  const { impact, result, update } = form;
  const linked = result.ruleUpdates.find((x) => x.linked);
  return (
    <section className="policy-final">
      <div className="nx-row">
        <h3>最终出口职责</h3>
        <b className="nx-tag is-warn">必选替代</b>
      </div>
      <label>
        替代最终出口
        <Destination
          impact={impact}
          label="替代最终出口"
          special
          value={result.finalChange || ""}
          pick={(final) => update({ final })}
        />
      </label>
      {linked && (
        <small>
          应用时将同步把末尾规则集（{linked.label.replace(/^RULE-SET /, "")}
          ）改投至同一替代组，保持与最终出口一致。
        </small>
      )}
      {result.finalChange === "DIRECT" && <Direct {...form} />}
    </section>
  );
}
export function RulesSection(form: Form) {
  const { impact, result, selection, update } = form;
  const { rules, active, disabled } = impact;
  const individual = selection.individual;
  const multiple = result.ruleUpdates.some((x) => !x.linked);
  return (
    <section>
      <h3>规则与例外引用 · {rules.length} 条</h3>
      <small>
        {active} 启用中 · {disabled} 已停用历史
        {disabled > 0 && "　禁用态规则仍受悬空目标校验约束，将同步安全改投。"}
      </small>
      {multiple && (
        <Modes
          labels={["批量改投至替代组（推荐）", "逐条处理"]}
          second={!!individual}
          choose={(perRow) => update({ individual: perRow ? {} : undefined })}
        />
      )}
      {multiple && !individual && (
        <label>
          统一改投至
          <Destination
            impact={impact}
            label="统一改投至"
            value={result.batch}
            pick={(rules) => update({ rules })}
            special
          />
        </label>
      )}
      {result.finalChange !== "DIRECT" && <Direct {...form} />}
      <Limit>
        {result.ruleUpdates.map((r) => {
          const set = (target: string | null) =>
            update({ individual: { ...individual, [r.key]: target } });
          return (
            <div className="policy-ref" key={r.key}>
              <div className="nx-row">
                <span className="nx-flow">
                  <small className={"nx-tag " + (r.enabled ? "is-ok" : "")}>
                    {r.enabled ? "启用中" : "已停用规则 · 历史目标"}
                  </small>
                  <span>{r.label}</span>
                </span>
                {(!individual || r.linked) && (
                  <b>
                    → {targetName(impact, r.next || "")}
                    {r.linked && " · 同最终出口"}
                  </b>
                )}
              </div>
              {individual && !r.linked && (
                <div className="nx-flow">
                  {r.next === null ? (
                    <span className="nx-danger">将移除此规则</span>
                  ) : (
                    <Destination
                      impact={impact}
                      label={"改投 " + r.label}
                      special
                      value={r.next}
                      pick={set}
                    />
                  )}
                  {r.optional && (
                    <B
                      variant="ghost"
                      className="nx-danger"
                      onClick={() => set(r.next === null ? result.batch : null)}
                    >
                      {r.next === null ? "保留" : "移除"}
                    </B>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </Limit>
    </section>
  );
}
export function ParentSection(form: Form) {
  const { impact, result, selection, update } = form;
  const { parents } = impact,
    strip = result.replacement === null;
  const rows = result.parentUpdates;
  const errors = result.blockingErrors;
  const hiddenError = rows
    .slice(5)
    .some((r) =>
      errors.some(
        (e) => e.group === r.parent.id && e.code !== "parent-required",
      ),
    );
  return (
    <section>
      <h3>
        父策略组成员引用 · {parents.length} 个父组 ·{" "}
        {parents.filter((x) => x.wasFirstChoice).length} 处首选
      </h3>
      <Modes
        labels={["替换为替代组（推荐 · 自动去重）", "从父组中剔除"]}
        second={strip}
        choose={(remove) => update({ parents: remove ? null : undefined })}
      />
      {!strip && (
        <label>
          统一替换为
          <Destination
            impact={impact}
            label="统一替换为"
            value={result.replacement!}
            pick={(parents) => update({ parents })}
          />
        </label>
      )}
      {!impact.rules.length && result.finalChange !== "DIRECT" && (
        <Direct {...form} />
      )}
      <Limit force={hiddenError}>
        {rows.map(
          ({
            parent,
            index,
            primary,
            newFirstChoice,
            wasFirstChoice,
            deduplicated,
            next,
          }) => {
            const { id, name, members } = parent;
            const error = errors.find((e) => e.group === id);
            const value =
              selection.overrides && Object.hasOwn(selection.overrides, id)
                ? selection.overrides[id]
                : undefined;
            const items = members.map((m) => memberName(impact, m)).join("、");
            return (
              <article
                key={id}
                className="policy-ref"
                data-invalid={!!error}
                tabIndex={-1}
              >
                <div className="nx-row">
                  <div className="nx-flow">
                    <b>{name}</b>
                    <small>
                      {parent.type}
                      {parent.disabled && " · 已停用"}
                    </small>
                    {wasFirstChoice ? (
                      <small className="nx-tag is-warn">★ 当前首选位</small>
                    ) : (
                      <small>第 {index + 1} 位</small>
                    )}
                  </div>
                  <Destination
                    impact={impact}
                    label={"单独覆盖 " + name}
                    value={
                      value === undefined ? "@inherit" : (value ?? "@remove")
                    }
                    pick={(key) => {
                      const overrides = { ...selection.overrides };
                      if (key === "@inherit") delete overrides[id];
                      else overrides[id] = key === "@remove" ? null : key;
                      update({ overrides });
                    }}
                  >
                    <option value="@inherit">单独覆盖 · 跟随统一</option>
                    <option value="@remove">仅从该父组剔除</option>
                  </Destination>
                </div>
                <details className="policy-items">
                  <summary>
                    {members.length} 项 · {items}
                  </summary>
                  <small>{items}</small>
                </details>
                <div>
                  {next === null
                    ? "将从父组中剔除"
                    : "替换为「" + targetName(impact, next) + "」"}
                  {deduplicated && " · 已存在，自动去重"}
                </div>
                {wasFirstChoice && (
                  <div className="policy-warn">
                    首选变化：{memberName(impact, primary)} →{" "}
                    {memberName(impact, newFirstChoice)}
                  </div>
                )}
                <Reveal show={!!error}>
                  <p className="policy-precheck-alert">{error?.message}</p>
                </Reveal>
              </article>
            );
          },
        )}
      </Limit>
    </section>
  );
}
