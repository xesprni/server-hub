import type { WindowControls } from "./useCharts";
import { phrase, txt } from "../../locale";
import { show } from "../../series";
import { timeLabel } from "./model";

export function CursorTip({
  controls,
  span,
  cursor,
}: {
  controls: WindowControls;
  span: number;
  cursor: number;
}) {
  const { items, read } = controls;
  return (
    <div className="cross-tip" data-at={cursor}>
      {timeLabel(cursor, span, true)} ·{" "}
      {items.map((it) => {
        const p = read(it);
        return (
          <span key={it.id}>
            <i className="carrier-swatch" style={{ background: it.color }} />
            {items.length > 1 && it.label + " "}
            {p?.value == null
              ? p?.outage
                ? phrase("中断")
                : phrase("缺测")
              : show(p.value, it.unit)}
            {items.length === 1 &&
              p?.peak != null &&
              p.peak !== p.value &&
              " · " + txt("峰值 ", "Peak ") + show(p.peak, it.unit)}
            {items.length === 1 &&
              p?.coverage != null &&
              p.coverage < 1 &&
              " · " +
                txt("覆盖 ", "Coverage ") +
                Number((100 * p.coverage).toFixed(2)) +
                "%"}
          </span>
        );
      })}
    </div>
  );
}
