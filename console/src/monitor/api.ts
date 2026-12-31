import { monitor, request, type Row } from "../api";
import type { Snapshot } from "../telemetry";
import type { Sample } from "../models";
export type Observation = Sample & { at: number };
const wsUrl = (ticket: string) =>
  monitor.replace(/^http/, "ws") + "/live?ticket=" + encodeURIComponent(ticket);
export const monitoring = {
  snapshot: (host?: string, signal?: AbortSignal) =>
    request<Snapshot[]>(
      "/monitor-overview" + (host ? "?host=" + encodeURIComponent(host) : ""),
      undefined,
      "GET",
      undefined,
      signal,
    ),
  trends: (host: string, from: number, until: number, signal?: AbortSignal) =>
    request<Observation[]>(
      "/metrics/trends?" +
        new URLSearchParams({ host, from: String(from), until: String(until) }),
      undefined,
      "GET",
      undefined,
      signal,
    ),
  events: (id: string) => request("/incidents?host=" + id),
  capacity: (id: string, signal?: AbortSignal) =>
    request(
      "/usage?host=" + encodeURIComponent(id),
      undefined,
      "GET",
      undefined,
      signal,
    ),
  rules: (id: string, signal?: AbortSignal) =>
    request<{ rules: Row; revision: number }>(
      "/alert-rules?host=" + encodeURIComponent(id),
      undefined,
      "GET",
      undefined,
      signal,
    ),
  save: (host: string, rules: Row, revision: number) =>
    request("/alert-rules", { host, rules, revision }, "PUT"),
  async ticket(host: string, signal?: AbortSignal) {
    const { ticket } = await request<{ ticket: string }>(
      "/monitor-ticket",
      {
        host,
      },
      "POST",
      undefined,
      signal,
    );
    return wsUrl(ticket);
  },
  async fleetTicket(signal?: AbortSignal) {
    const response = await request<
      { ticket: string } | { aggregateOnly: true }
    >("/monitor-fleet-ticket", {}, "POST", undefined, signal);
    return "ticket" in response ? wsUrl(response.ticket) : null;
  },
};
