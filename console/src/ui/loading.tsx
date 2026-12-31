import { phrase } from "../locale";
export function Loading() {
  return (
    <section role="status" aria-busy="true">
      <p className="sr-only">{phrase("正在读取监控…")}</p>
      <div className="hosts-grid" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="panel">
            <div className="skeleton h-5 w-2/3" />
            <div className="skeleton my-5 h-10" />
            <div className="skeleton h-24" />
          </div>
        ))}
      </div>
    </section>
  );
}
