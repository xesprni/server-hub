# 客户门户和商业运营

独立 React 门户提供浏览、账户安全、购物车、在线充值、支付、订单、收据与同套餐续费。见[接口合同](../portal-api/contracts/README.md)与[收款和履约](payments.md)。站点发布与商品写入使用内网 Hub 的既有认证、事务、审计和命令幂等机制。公开 API 不持有 Hub 凭据，也不接受管理 Bearer。

## 身份与迁移顺序

在专用 PostgreSQL 18 集群的 hub 库执行。角色在整个集群内生效。升级前核对原有角色成员、扩展、公共 Schema 的其他调用者和备份。脚本会撤销 PUBLIC 的连接、临时对象、Schema 和业务对象权限。若集群混用，先隔离恢复和评估其他数据库的影响。不要在业务进程里执行授权。

1. 为 DB_OWNER_KEY、DB_APP_KEY、HUB_MIGRATION_KEY、PORTAL_MIGRATION_KEY、PORTAL_APP_KEY、BOOTSTRAP_KEY、PORTAL_KEY、SETTLEMENT_KEY、HOOK_KEY、FULFILL_KEY 分别生成 32 字节随机值，使用十六进制表示。保留 PORTAL_KEY 的备份，它保护会话、邮件挑战指纹和验证器种子。更换它会使存量凭证不可用。
2. 停止写入并由专用数据库管理作业以 psql 依次执行 deploy/identities.sql 和 deploy/payment-roles.sql。只有管理作业接触建库密钥。它把历史 Hub 对象移交给 hub_owner，并创建 portal_owner 拥有的独立 Schema。两名所有者均 NOLOGIN，不使用跨域外键。
3. 在独立进程中给 hub-api migrate 传入 hub_migrator 对应的 DATABASE_URL 及 BOOTSTRAP_KEY。迁移池切换到 hub_owner 并固定 public。旧 17 个迁移和校验和不变。初始化管理员沿用既有首次插入语义。
4. 仅给 portal-api migrate 传入 portal_migrator 对应的 DATABASE_URL。专用连接切换为 portal_owner，固定 portal，校验当前 Schema 与历史属主后执行 SQLx 迁移。既有三个版本保留原校验和。第二期依序执行 0004 到 0015。旧会话首次调用交易接口需要重新登录，以建立独立的交易凭据。公开启动路径不运行迁移。
5. 由数据库管理作业按顺序执行 deploy/runtime.sql、deploy/portal-grants.sql 和 deploy/fulfillment.sql。前者使用 APP_KEY，即 DB_APP_KEY。运行时池分别固定 pg_catalog、业务 Schema 和末位 pg_temp。复验两条 _sqlx_migrations 历史、角色越权负例和旧业务后，才开放服务。
6. Compose 的授权镜像仅打包受审脚本。数据库只挂命名卷。默认启动 Hub，COMMERCE_ENABLED 默认关闭。通过 portal profile 选择公开 API 和内网履约进程，PORTAL_WRITES 默认关闭。显式设定 PORTAL_ORIGIN、PORTAL_PORT，并保证前端同源入口与内网管理台分别隔离。可先用 docker compose 的 config -q 检查配置，不打印解析后的秘密。

| 身份 | 允许范围 |
| --- | --- |
| hub_app | public 内清单指定的表和序列。门户商品和价格、追加式品牌修订与发布、客户目录与受限冻结列、撤会话投影和安全事件。无客户密码、验证码、会话摘要或验证器种子。 |
| portal_runtime | 只读 live_site、live_catalog 和仅列通道类别与环境的 live_methods。账户、会话、限流和单次挑战由其本人用例处理，不能修改冻结状态或配置价格、触碰 public。禁止对外提供 SQL 或任意查询代理。 |
| portal_hook | 只取指定通道的加密验签材料并记录验签后的事件或银行借记证据。 |
| portal_settlement | 只在租约下认领任务、读取匹配的银行退回证据、提交核实结果，无 Hub 表访问。 |
| hub_fulfill | 只允许领任务、报告失败、执行带租约的交付。无法直接写 Hub 订阅。 |
| 两个 migrator | NOINHERIT，仅能显式进入各自所有者身份。迁移凭据不传入运行容器。 |

**回退**。关闭公开写入和商业域，排空收款、退款与履约后停止全部门户进程、独立回调及内网履约进程，排空连接。在专用环境完成备份后可执行 deploy/portal-revoke.sql 撤销会话和跨域授权。保留账户、配置历史与审计。重新启用时按上述顺序重放授权并验证。回滚展示内容在商业运营中选择旧发布记录，产生递增的新版本。

## 服务与前端

- 按域组织 routes、domain、service 和 repository。账户偏好通过认证域门面复用持锁的身份校验，所有者取自会话。绑定材料只在本人刚验证密码的流程中显示。口令使用 Argon2id，令牌按用途以 HMAC 摘要存储，TOTP 种子使用随机 nonce 的 AES-GCM 并绑定客户 ID。前端和服务端错误通过稳定 code 和 params 关联。消息、收据、导入名按当前版本或未来业务快照继承。
- 在 portal 和 console 分别运行 npm ci 和 npm run build。静态资源与 edge.js 组成各自的部署单元。Portal 边缘的 PORTAL_API 指向专用上游，PORTAL_ORIGIN 与浏览器入口完全一致。公网只允许列明的 /api 请求，路径剥离前缀后转发，/ready 留在私网。生产入口要求 HTTPS。真实反代部署应再按来源施加独立速率和体积限制。控制台的 VITE_HUB、VITE_MONITOR 与边缘白名单保持一致。
- 新语种增加 portal/locales 下的区域目录，提供 meta.json 和现有各命名空间。meta 包含 tag、aliases、dir、name、english、short、region 与扁平 fallback 顺序。两个前端和门户构建脚本自动发现。重新构建语言资产后，由运营补齐商品文案和站点口号。已有语言内容修订无需重新构建。
- 本地验证采用 cargo build --locked -p portal-api --features local-mailbox 的调试产物。仅当监听地址与明文站点来源都位于回环且 PORTAL_MAILBOX 指向 0700 私有绝对目录时，才可写 0600 单次回执。PORTAL_WRITES=1 才允许写。不得提供静态访问该目录的路由。默认产物和优化发布产物拒绝该开关。真实邮件适配尚未开放，生产注册与找回会保持不可用。

## 反代与客户端地址

未设置 TRUSTED_PROXY_CIDRS 时，写请求按 TCP 对端计数。直接部署保持此默认值。反代部署时只填写直连网关和内部转发节点实际占用的 CIDR，以逗号分隔。限制来源网络，确保只有这些转发节点才能从受信地址连接后端。禁止把普通访客网段、公网通配段或共享出口无条件加入。CLIENT_IP_HEADER 默认 X-Portal-Client-IP，两端须配置相同的单一地址头。可选 X-Forwarded-For 等 X- 前缀头、CF-Connecting-IP 或 True-Client-IP，禁止复用 CSRF 头。

边缘先清除外部转发链，只从宿主提供的 clientAddress() 套接字适配器或 Workers 平台提供的 CF-Connecting-IP 取单一来源值。自建代理必须覆盖访客提供的头，内部每一跳只能追加它实际观察到的上游地址。后端仅在 TCP 对端受信时读取该头，合并多个字段并自右向左剥除受信代理，按最右非代理 IPv4 或 IPv6 地址限流。无效、空缺、超过 32 跳或全部受信时保守地使用对端地址。IPv4 映射地址归一化为 IPv4，转发格式只接受纯地址。每来源每分钟上限仍为 120 次写入。链路无可信来源时不要对公网开放共享代理。

## 密码与会话并发

PASSWORD_WORKERS 指定单进程并发密码任务数，支持 1 至 16，默认 4。等待队列额外容纳 32 个请求，最长 8 秒。估算内存时每个执行中的任务至少预留 19 MiB。密码哈希、校验与排队在事务之外执行。提交前按客户、会话、一次性凭证的顺序重新核对当前状态。启用和关闭验证器都会撤销既有会话，为当前设备重新签发凭证与 CSRF 挑战。因子操作按会话和客户分别限制，客户额度跨设备共享。

对已过期或已撤销会话以及到期挑战，安排数据库所有者在低峰期按留存策略分批清理，独立保留安全事件。不要为清理任务扩大运行身份权限。新迁移保留既有视图权限，在 live_site 与 live_catalog 上启用 security_barrier，商品变更额外写入不含自由文本说明的结构化价格与规格快照。

## 运营权限

所有商业动作需启用 COMMERCE_ENABLED=1、非流水线 scope、匹配菜单和对应权限。空菜单沿用既有按能力可见语义。后台写入提交 expected、reason 和 Idempotency-Key，冲突重新加载。Hub audit 同时记录已识别的拒绝操作，成功写入另追加 portal.operations，用 request_id 串联。

| 内网页面 | 权限与范围 |
| --- | --- |
| /commerce/plans，菜单 commerce.products | commerce.products.read 读取可见组。编辑、删除与新增还需 commerce.products.write 和 commerce.pricing.write。上架、下架和编辑在售商品需要 commerce.products.publish。选定组必须存在启用且未撤销的节点。分流方案需同组、启用、无用户专属绑定，来源有效且发布版本一致。此处不发货或承诺节点实时可用。 |
| 同页的站点品牌 | commerce.brand.read 读取，commerce.brand.write 提交多语修订。另一位具有 commerce.brand.publish 的运营人员发布。历史发布可由发布人回滚。Logo 仅接受几何路径数据，邮件、收据和订阅名称留空时继承。 |
| /commerce/customers，菜单 commerce.customers | commerce.customers.read 查看脱敏目录与安全历史，commerce.customers.pii 读取昵称和邮箱。commerce.customers.restrict 冻结同时撤销全部会话。commerce.customers.review 解冻。commerce.sessions.revoke 单独强制登出。 |
| 同页的订单与调账 | commerce.orders.read 只读范围内订单。全部行都须属于获准的节点组。commerce.orders.retry 重试，commerce.orders.refund 按原分摊退款。commerce.customers.read、commerce.wallet.adjust 与 commerce.global 同时满足才允许调账。 |
| 同页的 Wise 核销 | commerce.wise.read 配合 commerce.wise.propose、commerce.wise.approve 或 commerce.wise.reject 分别控制录入、复核或驳回。未匹配流水和跨组充值需要 commerce.global。 |
| /commerce/channels，菜单 commerce.channels | commerce.global 与 commerce.channels.read 共同控制查看。变更另需 commerce.channels.write，旧密钥不可读。 |

## 隔离验证

先执行 README 的静态与编译检查，再构建带 local-mailbox 的门户调试程序。运行 python3 tests/portal_ci.py，LAB_CONTEXT 使用实际本机的 default 或 desktop-linux。它只创建随机命名的网络、数据卷、数据库和进程，在新建与模拟升级两个环境重复迁移、验证负权限、回退、核对实体、实测认证、运营开关和真实写入，并只清理自己创建的临时资源。Node 边缘测试对照每个已登记方法。

Playwright 使用独立的回环服务与已构建边缘资源，需提供 PLAYWRIGHT、LAB_DB、PORTAL_MAILBOX、TEST_PORTAL、PORTAL_ORIGIN、TEST_HUB、CONSOLE_ORIGIN、BOOTSTRAP_KEY、REVIEWER 和 READER。只用隔离身份。REVIEWER 有品牌读取及发布权限，READER 有目录和客户只读权限且没有 PII 权限。先通过运营页配置真实节点组与至少一个包含 1 个月和 12 个月的上架方案。依次执行 node tests/portal-flows.mjs、node tests/portal-commerce.mjs、node tests/portal-matrix.mjs、node tests/portal-recovery.mjs 和 node tests/portal-ops-layout.mjs。前两者验证账户、交互和运营变更。矩阵覆盖 3 种语言、2 种主题和 3 种宽度下的 9 个页面，恢复脚本验证断网分包重试、键盘与 RTL。既有控制台脚本使用商业开关关闭的独立实例。


补充复验时在独立实验库运行 python3 tests/portal_demo.py 验证默认样本与修改保护。只有显式调用 seed_empty_catalog 才会在空目录创建样本。部署样例使用专用业务组与独立分流方案。运行 tests/portal-operations.mjs 时使用 tests/commerce_groups.py 的 hosted() 在同一实验库创建纯商业身份与主机托管组，将返回值分别传入 SELLER 和 HOSTED_GROUP。tests/portal-design.mjs 检查窄屏轨道、静态与隐藏帧和访客文案。tests/portal-resilience.mjs 验证断网、局部恢复、隐私模式与语言回退。测试环境不得使用业务凭据。
