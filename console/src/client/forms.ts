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
      : typeof v === "number"
        ? Number(val)
        : typeof v === "boolean"
          ? fd.has(k)
          : val;
  }
  return form.send ? form.send(data) : request(form.path, data, form.method);
}
