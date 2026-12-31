import type { RecordItem } from "../models";
import { request } from "../api";
export function useDisplay(rows: RecordItem[]) {
  return {
    active: rows.filter((row) => Number(row.expires) * 1000 > Date.now())
      .length,
    disable: () => request("/display-grants/revoke-all", { confirmed: true }),
  };
}
