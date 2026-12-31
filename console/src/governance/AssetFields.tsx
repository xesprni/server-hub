import { useState } from "react";
import { NativeSelect } from "../ui/controls";
import { cycles, type Asset } from "../telemetry";
import { phrase } from "../locale";
import { timeInput } from "../presentation/terms";
export function AssetFields({ asset: a }: { asset?: Asset }) {
  const [region, set] = useState(a?.region ?? "");
  return (
    <div className="form-grid">
      <label>
        {phrase("地区或城市")}
        <input
          name="region"
          value={region}
          maxLength={40}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <label>
        {phrase("标签（逗号分隔）")}
        <input name="tags" defaultValue={a?.tags.join(", ")} />
      </label>
      <label>
        {phrase("纬度（南纬为负）")}
        <input
          name="lat"
          type="number"
          min="-90"
          max="90"
          step="any"
          disabled={!region}
          required={!!region}
          defaultValue={a?.lat ?? ""}
        />
      </label>
      <label>
        {phrase("经度（西经为负）")}
        <input
          name="lon"
          type="number"
          min="-180"
          max="180"
          step="any"
          disabled={!region}
          required={!!region}
          defaultValue={a?.lon ?? ""}
        />
      </label>
      <label>
        {phrase("价格")}
        <input
          name="price"
          type="number"
          min="0"
          max="10000000000"
          step="any"
          defaultValue={a?.price ?? 0}
        />
      </label>
      <label>
        {phrase("币种")}
        <NativeSelect name="currency" defaultValue={a?.currency}>
          {["USD", "CNY", "HKD", "EUR", "JPY", "GBP", "TWD"].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </NativeSelect>
      </label>
      <label>
        {phrase("续费周期")}
        <NativeSelect name="cycle" defaultValue={a?.cycle}>
          {Object.entries(cycles).map(([k, n]) => (
            <option key={k} value={k}>
              {n}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label>
        {phrase("提前提醒天数")}
        <input
          name="lead"
          type="number"
          min="0"
          max="365"
          defaultValue={a?.lead ?? 7}
          required
        />
      </label>
      <label className="whole">
        {phrase("到期时间（本地时间，留空不提醒）")}
        <input
          name="expires"
          type="datetime-local"
          step="1"
          defaultValue={timeInput(a?.expires)}
        />
      </label>
    </div>
  );
}
