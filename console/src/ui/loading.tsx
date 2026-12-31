import { phrase } from "../locale";
export function Loading() {
  return (
    <section role="status" aria-busy="true">
      <p>{phrase("正在读取监控…")}</p>
      <div className="loading-grid" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} />
        ))}
      </div>
    </section>
  );
}
