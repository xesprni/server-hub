import { monitor, request, type Row } from "../api";
import type { Snapshot } from "../telemetry";
import type { Sample } from "../models";
export type Observation = Sample & { at: number };
const wsUrl = (ticket: string) =>
  monitor.replace(/^http/, "ws") + "/live?ticket=" + encodeURIComponent(ticket);
export const monitoring = {
  snapshot: (host?: string) =>
    request<Snapshot[]>(
      "/monitor-overview" + (host ? "?host=" + encodeURIComponent(host) : ""),
    ),
  trends: (host: string, from: number, until: number) =>
    request<Observation[]>(
      "/metrics/trends?" +
        new URLSearchParams({ host, from: String(from), until: String(until) }),
    ),
  events: (id: string) => request("/incidents?host=" + id),
  capacity: (id: string) => request("/usage?host=" + id),
  rules: (id: string) =>
    request<{ rules: Row; revision: number }>(
      "/alert-rules?host=" + encodeURIComponent(id),
    ),
  save: (host: string, rules: Row, revision: number) =>
    request("/alert-rules", { host, rules, revision }, "PUT"),
  async ticket(host: string) {
    const { ticket } = await request<{ ticket: string }>("/monitor-ticket", {
      host,
    });
    return wsUrl(ticket);
  },
  async fleetTicket() {
    const response = await request<
      { ticket: string } | { aggregateOnly: true }
    >("/monitor-fleet-ticket", {});
    return "ticket" in response ? wsUrl(response.ticket) : null;
  },
};
