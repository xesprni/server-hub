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

## 交易接口

所有写入都需要当前会话凭据、同源挑战和单个非空 UUID Idempotency-Key。按客户、操作、键和规范化载荷复用结果。相同键对应另一载荷时返回冲突。所有 USD 金额字段均为无小数点的十进制美分字符串。客户端只提交预期金额。身份、最终价、权益与到账均在服务器端确定。

| 路径 | 输入与返回 |
| --- | --- |
| GET /cart | items、实时 total 和 version。失效的商品不得结算。 |
| POST /cart/items、PATCH /cart/items/{id} | 加购使用 sku_id、quantity。更新只提交 quantity，路径 id 为 SKU。 |
| POST /cart/items/{id}/remove、POST /cart/clear | 移除单项或清空，返回更新后的购物车。 |
| POST /orders | 公共字段 kind、expected_total、wallet、channel。通道为 stripe、crypto、wise、balance。crypto 另需 asset、network。purchase 可选 source 为 cart 并传 version，直接购买则传 sku_id、revision、quantity。topup 传 minor 且 wallet 为零。renew 传原 service_id、同套餐 sku_id、revision、quantity 为一。返回 id。 |
| GET /orders、GET /orders/{id} | 列表可传 kind、status、offset，每页 20 项。详情保留条款、品牌、语言、行项目、支付分摊和退款累计值。 |
| POST /orders/{id}/resume、POST /orders/{id}/cancel | 请求查单或取消，继续使用原订单。取消需等待上游确认，仍在确认中的收款进入核对。 |
| GET /wallet、GET /wallet/ledger | 可用 available、冻结 held、通道及币种网络组合。流水用 kind、offset 筛选分页。 |
| GET /services | 本人服务、不可变套餐快照和有效期，支持 offset。链接、轮换和流量图不在本期。 |
| POST /webhooks/{channel} | 独立 hook 监听器，路径为不可变通道修订 ID。没有门户边缘挂载。签名校验头与对账限制见[支付部署](../../docs/payments.md)。 |

收款后，新购与续费生成交付任务，充值只记余额。挂起订单到期后查单，确认无实收后释放冻结。迟到、少付、错链或不完整凭证需核对。优惠码和跨套餐升级只保留数据边界。
