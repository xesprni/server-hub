import { txt } from "../locale";
import { operationName } from "./operations";
import { dictionary, type DisplayValue } from "./terms";
const commands = dictionary({
  me: ["查看当前账号", "View current account"],
  login: ["登录运维台", "Sign in"],
  logout: ["退出登录", "Sign out"],
  roles: ["查询角色", "List roles"],
  role: ["保存角色", "Save role"],
  grants: ["查询运维账号", "List accounts"],
  grant: ["签发账号凭据", "Issue account key"],
  audit: ["查询审计记录", "View audit log"],
  enroll: ["签发接入凭据", "Issue enrollment"],
  groups: ["查询主机组", "List host groups"],
  hosts: ["查询主机列表", "List hosts"],
  host: ["查看主机详情", "View host"],
  moveHost: ["移动主机组", "Move host"],
  policy: ["修改主机权限", "Change host policy"],
  revoke: ["撤销主机凭据", "Revoke host"],
  instances: ["查询服务清单", "List services"],
  preview: ["预览服务接管", "Preview adoption"],
  adopt: ["更新服务接管", "Update adoption"],
  task: ["下发任务", "Submit task"],
  file: ["提交文件操作", "Submit file operation"],
  result: ["查询任务结果", "Get task result"],
  inspectTask: ["核验任务", "Inspect task"],
  fenceTask: ["隔离任务", "Fence task"],
  transfer: ["创建文件传输", "Create file transfer"],
  transferStatus: ["查看传输进度", "View transfer"],
  putPart: ["上传分片", "Upload chunk"],
  getPart: ["下载分片", "Download chunk"],
  finishTransfer: ["完成传输", "Complete transfer"],
  cancelTransfer: ["取消传输", "Cancel transfer"],
  quotaEvents: ["查询配额提醒", "View quota alerts"],
  newUpgrade: ["创建升级批次", "Schedule upgrade"],
  upgrades: ["查询升级批次", "List upgrades"],
  fleetTicket: ["申请总览实时连接", "Request fleet stream"],
  ticket: ["申请主机实时连接", "Request host stream"],
  overview: ["查看监控总览", "View fleet monitoring"],
  trends: ["查看指标趋势", "View trends"],
  metrics: ["查询监控指标", "Query metrics"],
  summary: ["查看指标汇总", "View metric summary"],
  monitorSettings: ["修改监控设置", "Update monitoring settings"],
  notifications: ["查询通知", "View notifications"],
  incidents: ["查看告警事件", "View incidents"],
  capacity: ["查看监控用量", "View monitoring usage"],
  probes: ["查询探测目标", "View probe targets"],
  setProbes: ["修改探测目标", "Update probe targets"],
  channels: ["查询通知渠道", "View delivery channels"],
  rules: ["保存告警规则", "Save alert rules"],
  ruleList: ["查询告警规则", "View alert rules"],
  artifacts: ["查询制品", "List artifacts"],
  artifact: ["登记制品", "Register artifact"],
  policies: ["查询发布策略", "List release policies"],
  configure: ["修改发布策略", "Update release policy"],
  plan: ["预览发布", "Preview release"],
  release: ["创建发布", "Create release"],
  releases: ["查询发布列表", "List releases"],
  detail: ["查看发布详情", "View release"],
  decide: ["处理发布决策", "Record release decision"],
  machines: ["查询机器凭据", "List machines"],
  machine: ["签发机器凭据", "Issue machine key"],
  rotateMachine: ["轮换机器凭据", "Rotate machine key"],
  revokeMachine: ["撤销机器凭据", "Revoke machine key"],
  rotateNode: ["轮换节点凭据", "Rotate node key"],
  revokeNode: ["撤销节点凭据", "Revoke node key"],
  nodes: ["查询节点", "List nodes"],
  node: ["添加节点", "Create node"],
  editNode: ["修改节点", "Update node"],
  nodeGroups: ["查询节点组", "List node groups"],
  nodePlan: ["预览节点发布", "Preview node release"],
  nodeDeploy: ["提交节点发布", "Deploy node"],
  credential: ["轮换订阅凭据", "Rotate subscription credential"],
  subscriptions: ["查询订阅", "List subscriptions"],
  subscription: ["创建订阅", "Create subscription"],
  sub: ["查看订阅详情", "View subscription"],
  editSub: ["修改订阅", "Update subscription"],
  rotate: ["换发订阅链接", "Replace subscription link"],
  reset: ["重置订阅用量", "Reset usage"],
  traffic: ["查询流量", "View traffic"],
  reports: ["查询流量报告", "View traffic reports"],
  displays: ["查询展示授权", "List display grants"],
  grantDisplay: ["签发展示授权", "Issue display access"],
  revokeDisplay: ["撤销展示授权", "Revoke display access"],
  disableDisplays: ["撤销全部展示授权", "Revoke all display access"],
});
export function auditAction(key: string, request: string | undefined) {
  // Agent receipts and control requests can share an operation code.
  return !request && operationName(key) !== key
    ? operationName(key)
    : commands(key);
}
const responseNames = dictionary({
  "401": ["身份验证失败", "Unauthorized"],
  "403": ["无操作权限", "Forbidden"],
  "404": ["未找到", "Not found"],
  "409": ["状态冲突", "Conflict"],
  "422": ["执行失败", "Operation failed"],
  "429": ["请求过多", "Rate limited"],
  "503": ["服务暂不可用", "Service unavailable"],
});
export function responseCode(code: number): DisplayValue {
  const name = responseNames(String(code));
  const success = code >= 200 && code < 300;
  return {
    text:
      (success
        ? txt("成功", "Success")
        : name !== String(code)
          ? name
          : code >= 400
            ? txt("请求失败", "Request failed")
            : txt("响应", "Response")) +
      " · " +
      code,
    tone: success ? "ok" : code >= 400 ? "crit" : "missing",
  };
}
