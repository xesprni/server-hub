import { request, type Row } from "../api";
export type Run = (fn: () => Promise<any>) => void;
export type Form = {
  title: string;
  path: string;
  values: Row;
  method?: string;
  send?: (v: Row) => Promise<any>;
};
export const forms: Record<string, Form> = {
  upgrades: {
    title: "逐台升级探针",
    path: "/upgrades",
    values: { hosts: [], version: "", digest: "" },
  },
  hosts: {
    title: "接入主机",
    path: "/enrollments",
    values: { host: "", group: "" },
  },
  nodes: {
    title: "添加节点",
    path: "/nodes",
    values: {
      name: "",
      address: "",
      port: 8388,
      grp: "",
      host: "",
      service: "",
      machine: "",
      routes: [],
    },
  },
  subscriptions: {
    title: "创建订阅",
    path: "/subscriptions",
    values: {
      name: "",
      nodes: [],
      groups: [],
      expires: 0,
      quota: 0,
      period: 0,
    },
  },
  roles: {
    title: "保存角色",
    path: "/roles",
    values: { name: "", permissions: [], groups: [], menus: [] },
  },
  grants: {
    title: "签发或替换账号密钥",
    path: "/grants",
    values: { name: "", role: "", enabled: true, scope: "" },
  },
  artifacts: {
    title: "登记制品",
    path: "/artifacts",
    values: {
      service: "",
      environment: "",
      version: "",
      digest: "",
      kind: "package",
      os: "linux",
      arch: "aarch64",
      config: "",
      event: "",
      compatible: false,
    },
  },
  "release-policies": {
    title: "配置发布策略",
    path: "/release-policies",
    method: "PUT",
    values: {
      service: "",
      environment: "",
      hosts: [],
      mode: "manual",
      strategy: "pause",
      grace: 1,
      timeout: 15,
    },
  },
  releases: {
    title: "预览发布",
    path: "/releases/preview",
    values: { artifact: 1 },
  },
};

export function submit(form: Form, fd: FormData) {
  const data: Row = {};
  for (const [k, v] of Object.entries(form.values)) {
    const val = String(fd.get(k) ?? "").trim();
    if (k === "targets" || k === "routes") {
      try {
        data[k] = JSON.parse(val);
      } catch {
        throw Error("请填写有效的 JSON");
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
