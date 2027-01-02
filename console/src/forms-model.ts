import { phrase } from "./locale";
import type { Row } from "./models";
export type Run = (fn: () => Promise<unknown>) => void;
export type Form = {
  title: string;
  path: string;
  values: Row;
  method?: string;
  host?: string;
  caps?: string[];
  nodeGroups?: { id: number; name: string }[];
  existing?: boolean;
  notice?: string;
  editor?: "rules" | "asset";
  send?: (v: Row) => Promise<unknown>;
};
export const forms: Record<string, Form> = {
  upgrades: {
    title: phrase("逐台升级探针"),
    path: "/upgrades",
    values: { hosts: [], version: "", digest: "" },
  },
  hosts: {
    title: phrase("接入主机"),
    path: "/enrollments",
    values: { host: "", group: "" },
  },
  machines: {
    title: phrase("签发机器凭据"),
    path: "/machines",
    values: { grp: "" },
  },
  nodes: {
    title: phrase("添加节点"),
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
    title: phrase("创建订阅"),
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
  "display-grants": {
    title: phrase("签发或替换展示授权"),
    path: "/display-grants",
    values: { name: "", groups: [], days: 30 },
  },
  roles: {
    title: phrase("保存角色"),
    path: "/roles",
    values: { name: "", permissions: [], groups: [], menus: [] },
  },
  grants: {
    title: phrase("签发或替换账号密钥"),
    path: "/grants",
    values: { name: "", role: "", enabled: true, scope: "" },
  },
  artifacts: {
    title: phrase("登记制品"),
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
    title: phrase("配置发布策略"),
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
    title: phrase("预览发布"),
    path: "/releases/preview",
    values: { artifact: 1 },
  },
};
