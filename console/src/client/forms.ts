import { txt } from "../locale";
import { phrase } from "../locale";
import { parseMonitor } from "./rules";
import { request } from "../api";
import type { Row } from "../models";
import type { Form } from "../forms-model";
export function submit(form: Form, fd: FormData) {
  if (form.editor && form.send)
    return form.send(parseMonitor(fd, form.editor, form.values));
  const data: Row = {};
  for (const [k, v] of Object.entries(form.values)) {
    const val = String(fd.get(k) ?? "").trim();
    if (k === "node_group_ids") {
      const before = v as number[],
        after = fd.getAll(k).map(Number);
      data.add_group_ids = after.filter((id) => !before.includes(id));
      data.remove_group_ids = before.filter((id) => !after.includes(id));
      continue;
    }
    if (k === "targets" || k === "routes") {
      try {
        data[k] = JSON.parse(val);
      } catch {
        throw Error(phrase("请填写有效的 JSON"));
      }
      continue;
    }
    if (
      form.path.startsWith("/nodes") &&
      ["machine", "host", "service"].includes(k)
    ) {
      data[k] = val ? (k === "machine" ? Number(val) : val) : null;
      continue;
    }
    data[k] = Array.isArray(v)
      ? val
          .split(/[,， ]+/)
          .filter(Boolean)
          .map((x) => (k === "nodes" ? Number(x) : x))
      : typeof v === "number" || form.path === "/monitor-settings"
        ? Number(val)
        : typeof v === "boolean"
          ? fd.has(k)
          : val;
  }
  if (form.host && form.path === "/releases/preview") {
    return request<Row>(form.path, data).then((plan) => {
      const targets = plan.targets as { host: string }[];
      if (!targets.some((t) => t.host === form.host))
        throw Error(
          txt(
            "预览目标不包含当前主机，请检查制品和发布策略。",
            "The plan does not target this host. Check the artifact and release policy.",
          ),
        );
      return plan;
    });
  }
  return form.send ? form.send(data) : request(form.path, data, form.method);
}
