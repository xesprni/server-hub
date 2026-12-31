# 账户与目录接口

浏览器同源入口为 /api，后端去掉此前缀。完整方法和字面路径以 [routes.tsv](../../tests/routes.tsv) 的 portal 行为准，发布时同时验证 [边缘策略](../../portal/edge.js)。/ready 只供健康检查，不从公网代理。公网上游必须与 Hub 和 Console 分离。未知路由、越权代理、转发管理认证和重定向都不允许。

| 访问条件 | 路径与行为 |
| --- | --- |
| 无需登录 | GET /site-config 和 /products、/products/{slug} 接受 lang。目录支持 months、scene、featured，返回所有可选周期供本地切换。只读当前发布视图，包含 resolved_locale。USD 的 minor 是十进制整数字符串，exponent 为 2。 |
| 匿名或已登录 | GET /auth/context 返回可空 profile，签发 15 分钟同源挑战。写入需要 JSON、匹配 Origin、挑战 Cookie 和相同的 X-Portal-Csrf。会话变化后重新获取。 |
| 速率限制 | POST /auth/register 提交 email、password、locale。/auth/verifications 重发，/auth/verifications/confirm 需要原密码和 code。/auth/recovery 发起找回，/auth/recovery/confirm 用 code 和 next 重置密码。两类凭证隔离，发送统一 202，间隔 60 秒，10 分钟过期，失败五次失效。已绑定的验证器仍生效。 |
| 登录与退出 | POST /auth/login 提交 email、password，可附 otp。需要二次认证时返回 MFA_REQUIRED，重提密码与动态码或一次恢复码。成功只通过 HttpOnly 会话 Cookie 授权。/auth/logout 撤销当前会话。会话空闲 30 分钟或绝对 7 天到期。 |
| 仅本人 | GET /me，PATCH /me 接收 nickname、locale、timezone、revision。GET /me/security 返回最近 50 项安全事件。GET /me/sessions 列出活跃设备，POST /me/sessions/{id}/revoke 或 /me/sessions/revoke-others 撤销。客户 ID 来自锁内校验的会话。 |
| 再次验证 | POST /me/password 使用 password、next 和已启用的 otp，更改后所有设备退出。/me/mfa/enroll 要求当前密码，返回一次绑定种子。/me/mfa/confirm 要求动态码，返回一次恢复码集合。/me/mfa/disable 要求密码和动态码或恢复码。绑定和关闭会同时撤销其他设备。绑定窗口为 10 分钟，时间步为 30 秒，前后各允许一步且接受步严格递增。 |

错误返回 code、params 和 request_id，HTTP 状态码表示类别。客户端关键文案按命名空间加载 ICU 消息，禁止将服务端异常拼入界面。前端数据刷新依赖 no-store 和前台恢复校验，认证值和验证码不得进入查询串、错误或审计。

## 后续合同边界

本期没有购物车写入、支付驱动、回调、充值、账本、交付任务或消息消费者。以下约束用于后续评审，不注册端点。

| 合同 | 输入与不变量 | 输出或交接 |
| --- | --- | --- |
| CartLine 与 Quote | sku_id、quantity 为 1、可选 renew_service_id。单次同套餐手动续费与新购分单。服务端校验归属、在售版本、组、分流版本和 USD 金额。 | 固化商品修订、额度窗口、周期、品牌版本、快照、币种、总分和到期时间。优惠码与跨套餐升级受数据库关闭约束。 |
| Checkout | quote_id、wallet_minor、channel、expected_revision、幂等键。余额抵扣不超过应付额，至多一个外部通道。在线充值是独立资金用途，不允许用余额充值。 | 本地事务建立订单、冻结、支付尝试及 Outbox。余额全额覆盖时不创建外部扣款。 |
| PaymentProvider | Card（Visa、Mastercard）、Crypto、Wise、Balance 共用 capabilities、quote、create、query、cancel、verify_webhook、normalize_event、list_settlements、refund、query_refund。Sandbox 只在独立测试构建注入，使用同一接口与状态机。 | 返回 attempt_id、状态、应付分、渠道引用和下一步动作。未知能力返回 UNSUPPORTED。浏览器回跳、截图及未核验回调无记账权限。 |
| Settlement | 以渠道账户、环境、流水唯一键归并事实。充值贷记客户可用负债，组合支付原子捕获冻结并分配外部实收。 | 不可变借贷平衡凭证、资金状态与交付事件一次提交。退款按原来源累计限额分摊。 |
| Fulfillment | 内网工作身份验证已付款、代次、快照和可售资格，单事务写服务、订阅、分流和审计。 | 同套餐手动续费从 max(当前到期,重新生效时间) 延长，保留流量窗口和已用量。凭据、节点私钥和下载签名不由门户进程持有。 |
| BrandSnapshot 与通知 | 新邮件采用发布时 sender，收据抬头与订阅名称前缀按发布版本继承或覆盖。法定主体与协议标识独立。 | 历史收据不随回滚变化。消息、服务详情及新增语种随第三期交付。 |
