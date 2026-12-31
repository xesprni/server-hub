import { phrase, txt } from "../locale";
import { timeInput, zone } from "../presentation/terms";
import { Button } from "../ui/button";
import { Input } from "../ui/controls";

export function TrafficFilter() {
  const query = new URLSearchParams(location.search);
  return (
    <form
      className="actions traffic-filter"
      onSubmit={(e) => {
        e.preventDefault();
        const params = new URLSearchParams();
        new FormData(e.currentTarget).forEach((v, k) => {
          if (!v) return;
          const value = String(v);
          params.set(
            k,
            k === "from" || k === "until"
              ? String(Math.floor(Date.parse(value) / 1000))
              : value,
          );
        });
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
      <Button type="submit">{phrase("筛选")}</Button>
      {location.search && (
        <Button variant="outline" asChild>
          <a href="/traffic">{txt("清除筛选", "Clear filters")}</a>
        </Button>
      )}
    </form>
  );
}
