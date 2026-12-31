import { phrase, txt } from "../locale";
import type { Row } from "../models";
import { domain, present } from "../presentation/records";
import { heading, nodeFields } from "../presentation/headings";
import { zone, type DisplayValue } from "../presentation/terms";
import { Pill } from "./status";

export function Reading({ value }: { value: DisplayValue }) {
  return value.tone ? (
    <Pill tone={value.tone}>{value.text}</Pill>
  ) : (
    <span>{value.text}</span>
  );
}

export function Fields({
  value,
  depth = 0,
}: {
  value: unknown;
  depth?: number;
}) {
  if (value == null) return <span>—</span>;
  if (typeof value !== "object")
    return <Reading value={present("", value, {})} />;
  if (depth > 8) return <span>{phrase("已折叠深层数据")}</span>;
  if (Array.isArray(value))
    return value.length ? (
      <ol className="grid gap-3">
        {value.slice(0, 500).map((item, i) => (
          <li key={i} className="nested-record">
            <Fields value={item} depth={depth + 1} />
          </li>
        ))}
      </ol>
    ) : (
      <span>{phrase("无记录")}</span>
    );
  const row = value as Row,
    area = domain(row);
  const entries = Object.entries(row);
  if (entries.length === 1 && Array.isArray(row.data))
    return <Fields value={row.data} depth={depth + 1} />;
  if (area === "notifications") {
    const order = [
      "status",
      "source",
      "host",
      "at",
      "priority",
      "expires",
      "channels",
      "recipient",
      "muted",
      "delivered",
      "attempts",
      "dead",
      "level",
      "points",
      "single",
      "id",
      "generation",
    ];
    const sortKey = (k: string) =>
      order.includes(k) ? order.indexOf(k) : order.length;
    entries.sort(([a], [b]) => sortKey(a) - sortKey(b));
  }
  if (!entries.length) return <span>{phrase("已完成")}</span>;
  return (
    <>
      {area === "notifications" && (
        <p className="record-note">
          {txt(
            "历史事件，反映发生时的情况。",
            "Historical event at the time shown.",
          )}
        </p>
      )}
      <dl className="record-fields">
        {entries.map(([key, v]) => {
          const nested =
            v != null &&
            typeof v === "object" &&
            !(Array.isArray(v) && v.every((item) => typeof item !== "object"));
          const body = nested ? (
            <Fields value={v} depth={depth + 1} />
          ) : (
            <Reading value={present(key, v, row, area)} />
          );
          return (
            <div key={key}>
              <dt>
                {heading(key, area)}
                {area === "nodes" && Object.hasOwn(nodeFields, key) && (
                  <code className="field-key">{key}</code>
                )}
              </dt>
              <dd>
                {nested && depth > 0 ? (
                  <details>
                    <summary>{phrase("展开")}</summary>
                    {body}
                  </details>
                ) : (
                  body
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {area === "audit-events" && (
        <details className="audit-original">
          <summary>
            {txt("查看原始操作与时间", "Original operation and timestamp")}
          </summary>
          <dl className="record-fields">
            <div>
              <dt>{txt("操作代码", "Operation code")}</dt>
              <dd>{String(row.action)}</dd>
            </div>
            <div>
              <dt>{txt("原始时间", "Timestamp")}</dt>
              <dd>{String(row.at)}</dd>
            </div>
          </dl>
        </details>
      )}
      {(area === "audit-events" || area === "notifications") && (
        <p className="record-note">
          {txt("显示时区", "Time zone")} · {zone}
        </p>
      )}
    </>
  );
}
