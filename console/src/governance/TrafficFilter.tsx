import { useState } from "react";
import { phrase, txt } from "../locale";
import { timeInput, zone } from "../presentation/terms";
import { Button } from "../ui/button";
import { Input } from "../ui/controls";

export function TrafficFilter() {
  const [invalid, flag] = useState(false);
  const query = new URLSearchParams(location.search);
  return (
    <form
      className="actions traffic-filter"
      onSubmit={(e) => {
        e.preventDefault();
        const params = new URLSearchParams();
        for (const [k, v] of new FormData(e.currentTarget)) {
          if (!v) continue;
          const value = String(v);
          if (k === "from" || k === "until") {
            const seconds = Math.floor(Date.parse(value) / 1000);
            if (!Number.isSafeInteger(seconds) || seconds < 0)
              return flag(true);
            params.set(k, String(seconds));
          } else params.set(k, value);
        }
        if (
          params.has("from") &&
          params.has("until") &&
          Number(params.get("from")) >= Number(params.get("until"))
        )
          return flag(true);
        location.search = params.toString();
      }}
    >
      <label>
        {phrase("订阅编号")}
        <Input
          name="subscription"
          defaultValue={query.get("subscription") ?? ""}
        />
      </label>
      <label>
        {phrase("节点编号")}
        <Input name="node" defaultValue={query.get("node") ?? ""} />
      </label>
      {(["from", "until"] as const).map((k) => (
        <label key={k}>
          {k === "from" ? txt("起始时间", "Start") : txt("结束时间", "End")} ·{" "}
          {zone}
          <Input
            type="datetime-local"
            step="1"
            name={k}
            defaultValue={timeInput(query.get(k))}
          />
        </label>
      ))}
      {invalid && (
        <p role="alert">
          {txt(
            "请使用有效日期，起始时间须早于结束时间。",
            "Use valid dates with start before end.",
          )}
        </p>
      )}
      <Button type="submit">{phrase("筛选")}</Button>
      {location.search && (
        <Button variant="outline" asChild>
          <a href="/traffic">{txt("清除筛选", "Clear filters")}</a>
        </Button>
      )}
    </form>
  );
}
