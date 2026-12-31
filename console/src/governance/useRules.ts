import { useEffect, useState } from "react";
import { monitoring } from "../monitor/api";
import { parseMonitor } from "../client/rules";
import { txt } from "../locale";
type Loaded = Awaited<ReturnType<typeof monitoring.rules>>;
export function useRules(host: string, revision: number) {
  const [data, set] = useState<Loaded>(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [saved, notice] = useState(false);
  const [version, retry] = useState(0);
  useEffect(() => {
    let stopped = false;
    const controller = new AbortController();
    set(undefined);
    fail("");
    notice(false);
    if (host)
      monitoring
        .rules(host, controller.signal)
        .then((v) => {
          if (!stopped) set(v);
        })
        .catch(() => {
          if (!stopped)
            fail(
              txt(
                "无法读取告警规则，请检查权限。",
                "Could not load rules. Check access.",
              ),
            );
        });
    return () => {
      stopped = true;
      controller.abort();
    };
  }, [host, version, revision]);
  async function save(fd: FormData) {
    if (!data || busy) return;
    lock(true);
    fail("");
    notice(false);
    try {
      const rules = parseMonitor(fd, "rules", data.rules);
      await monitoring.save(host, rules, data.revision);
      const v = await monitoring.rules(host);
      set(v);
      notice(true);
      return true;
    } catch {
      fail(
        txt(
          "保存或复查失败。请检查权限、输入与修订，重新读取后再试。",
          "Save or verification failed. Check access, values and revision before retrying.",
        ),
      );
    } finally {
      lock(false);
    }
  }
  return { data, error, busy, saved, save, reload: () => retry((x) => x + 1) };
}
