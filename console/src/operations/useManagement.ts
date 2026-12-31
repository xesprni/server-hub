import { useState } from "react";
import type { Run, Form } from "../forms-model";
import type { Host } from "../models";
import { phrase } from "../locale";
import { hosts } from "../client/actions";
import { request } from "../api";

export function useManagement(
  id: string,
  host: Host | undefined,
  ask: (s: string) => Promise<boolean>,
  run: Run,
  edit: (f: Form) => void,
) {
  const [error, fail] = useState("");
  const path = "/hosts/" + id;
  async function prepare(policy: boolean) {
    fail("");
    try {
      const h = host ?? (await request<Host>(path));
      edit(
        policy
          ? {
              title: phrase("调整主机权限"),
              path: path + "/policy",
              method: "PUT",
              values: { policy: h.policy },
              caps: h.caps,
            }
          : {
              title: phrase("调整主机组"),
              path: path + "/group",
              method: "PUT",
              values: { group: h.grp },
            },
      );
    } catch (e) {
      fail(String(e));
    }
  }
  return {
    error,
    policy: () => prepare(true),
    group: () => prepare(false),
    revoke: async () => {
      if (await ask(id + " · " + phrase("撤销主机凭据并断开连接？")))
        run(async () => {
          const result = await hosts.revoke(id);
          if (!host) location.replace(path);
          return result;
        });
    },
  };
}
