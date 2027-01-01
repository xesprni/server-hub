import { dictionary } from "../presentation/terms";

export const eventName = dictionary({
  access_reset: ["重置节点凭据", "Node credentials reset"],
  access_rotate: ["重置订阅链接", "Subscription link reset"],
  verify: ["邮箱已验证", "Email verified"],
  login: ["登录成功", "Signed in"],
  failed: ["登录失败", "Failed sign-in"],
  logout: ["退出登录", "Signed out"],
  enroll: ["开始绑定验证器", "Authenticator setup started"],
  enabled: ["开启两步验证", "Two-step verification enabled"],
  disabled: ["关闭两步验证", "Two-step verification disabled"],
  recovery: ["使用恢复码", "Recovery code used"],
  revoke: ["撤销会话", "Session revoked"],
  password: ["修改密码", "Password changed"],
  reset: ["重置密码", "Password reset"],
  freeze: ["冻结", "Frozen"],
  unfreeze: ["解冻", "Unfrozen"],
});
