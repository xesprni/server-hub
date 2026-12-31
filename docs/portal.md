# 客户门户和商业运营

门户为独立 React 应用，公开浏览、注册验证、账户安全与后台管理属于本期。购买、资金和交付只在[合同边界](../portal-api/contracts/README.md)记录。站点发布与商品写入使用内网 Hub 的既有认证、事务、审计和命令幂等机制。公开 API 不持有 Hub 凭据，也不接受管理 Bearer。

## 身份与迁移顺序

在专用 PostgreSQL 18 集群的 hub 库执行。角色在整个集群内生效。升级前核对原有角色成员、扩展、公共 Schema 的其他调用者和备份。脚本会撤销 PUBLIC 的连接、临时对象、Schema 和业务对象权限。若集群混用，先隔离恢复和评估其他数据库的影响。不要在业务进程里执行授权。

1. 为 DB_OWNER_KEY、DB_APP_KEY、HUB_MIGRATION_KEY、PORTAL_MIGRATION_KEY、PORTAL_APP_KEY、BOOTSTRAP_KEY、PORTAL_KEY 分别生成 32 字节随机值，使用十六进制表示。保留 PORTAL_KEY 的备份，它保护会话、邮件挑战指纹和验证器种子。更换它会使存量凭证不可用。
2. 停止写入并由专用数据库管理作业以 psql 执行 deploy/identities.sql。只有管理作业接触建库密钥。它把历史 Hub 对象移交给 hub_owner，并创建 portal_owner 拥有的独立 Schema。两名所有者均 NOLOGIN，不使用跨域外键。
3. 在独立进程中给 hub-api migrate 传入 hub_migrator 对应的 DATABASE_URL 及 BOOTSTRAP_KEY。迁移池切换到 hub_owner 并固定 public。旧 17 个迁移和校验和不变。初始化管理员沿用既有首次插入语义。
4. 仅给 portal-api migrate 传入 portal_migrator 对应的 DATABASE_URL。专用连接切换为 portal_owner，固定 portal，校验当前 Schema 与历史属主后执行两笔 SQLx 迁移。公开启动路径不运行迁移。
5. 由数据库管理作业按顺序执行 deploy/runtime.sql 和 deploy/portal-grants.sql。前者使用 APP_KEY，即 DB_APP_KEY。运行时池分别固定 pg_catalog、业务 Schema 和末位 pg_temp。复验两条 _sqlx_migrations 历史、角色越权负例和旧业务后，才开放服务。
6. Compose 的授权镜像仅打包受审脚本。数据库只挂命名卷。默认启动 Hub，COMMERCE_ENABLED 默认关闭。通过 portal profile 选择公开 API，PORTAL_WRITES 默认关闭。显式设定 PORTAL_ORIGIN、PORTAL_PORT，并保证前端同源入口与内网管理台分别隔离。可先用 docker compose 的 config -q 检查配置，不打印解析后的秘密。

| 身份 | 允许范围 |
| --- | --- |
| hub_app | public 内清单指定的表和序列。门户商品和价格、追加式品牌修订与发布、客户目录与受限冻结列、撤会话投影和安全事件。无客户密码、验证码、会话摘要或验证器种子。 |
| portal_runtime | 只读 live_site、live_catalog。账户、会话、限流和单次挑战由其本人用例处理，不能修改冻结状态或配置价格、触碰 public。禁止对外提供 SQL 或任意查询代理。 |
| 两个 migrator | NOINHERIT，仅能显式进入各自所有者身份。迁移凭据不传入运行容器。 |

**回退**。关闭公开写入和商业域，停止门户进程并排空连接。在专用环境完成备份后可执行 deploy/portal-revoke.sql 撤销会话和跨域授权。保留账户、配置历史与审计。重新启用时按上述顺序重放授权并验证。回滚展示内容在商业运营中选择旧发布记录，产生递增的新版本。

## 服务与前端

- 按域组织 routes、domain、service 和 repository。账户偏好通过认证域门面复用持锁的身份校验，所有者取自会话。绑定材料只在本人刚验证密码的流程中显示。口令使用 Argon2id，令牌按用途以 HMAC 摘要存储，TOTP 种子使用随机 nonce 的 AES-GCM 并绑定客户 ID。前端和服务端错误通过稳定 code 和 params 关联。消息、收据、导入名按当前版本或未来业务快照继承。
- 在 portal 和 console 分别运行 npm ci 和 npm run build。静态资源与 edge.js 组成各自的部署单元。Portal 边缘的 PORTAL_API 指向专用上游，PORTAL_ORIGIN 与浏览器入口完全一致。公网只允许列明的 /api 请求，路径剥离前缀后转发，/ready 留在私网。生产入口要求 HTTPS。真实反代部署应再按来源施加独立速率和体积限制，Rust 服务仅信任直连地址。控制台的 VITE_HUB、VITE_MONITOR 与边缘白名单保持一致。
- 新语种增加 portal/locales 下的区域目录，提供 meta.json 和现有各命名空间。meta 包含 tag、aliases、dir、name、english、short、region 与扁平 fallback 顺序。两个前端和门户构建脚本自动发现。重新构建语言资产后，由运营补齐商品文案和站点口号。已有语言内容修订无需重新构建。
- 本地验证采用 cargo build --locked -p portal-api --features local-mailbox 的调试产物。仅当监听地址与明文站点来源都位于回环且 PORTAL_MAILBOX 指向 0700 私有绝对目录时，才可写 0600 单次回执。PORTAL_WRITES=1 才允许写。不得提供静态访问该目录的路由。默认产物和优化发布产物拒绝该开关。真实邮件适配尚未开放，生产注册与找回会保持不可用。

## 运营权限

所有商业动作需启用 COMMERCE_ENABLED=1、非流水线 scope、匹配菜单和对应权限。空菜单沿用既有按能力可见语义。后台写入提交 expected、reason 和 Idempotency-Key，冲突重新加载。Hub audit 同时记录已识别的拒绝操作，成功写入另追加 portal.operations，用 request_id 串联。

| 内网页面 | 权限与范围 |
| --- | --- |
| /commerce/plans，菜单 commerce.products | commerce.products.read 读取可见组。编辑、删除与新增还需 commerce.products.write 和 commerce.pricing.write。上架、下架和编辑在售商品需要 commerce.products.publish。选定组必须存在启用且未撤销的节点。分流方案需同组、启用、无用户专属绑定，来源有效且发布版本一致。此处不发货或承诺节点实时可用。 |
| 同页的站点品牌 | commerce.brand.read 读取，commerce.brand.write 提交多语修订。另一位具有 commerce.brand.publish 的运营人员发布。历史发布可由发布人回滚。Logo 仅接受几何路径数据，邮件、收据和订阅名称留空时继承。 |
| /commerce/customers，菜单 commerce.customers | commerce.customers.read 查看脱敏目录与安全历史，commerce.customers.pii 读取昵称和邮箱。commerce.customers.restrict 冻结同时撤销全部会话。commerce.customers.review 解冻。commerce.sessions.revoke 单独强制登出。 |

## 隔离验证

先执行 README 的静态与编译检查，再构建带 local-mailbox 的门户调试程序。运行 python3 tests/portal_ci.py，LAB_CONTEXT 使用实际本机的 default 或 desktop-linux。它只创建随机命名的网络、数据卷、数据库和进程，在新建与模拟升级两个环境重复迁移、验证负权限、回退、核对实体、实测认证、运营开关和真实写入，并只清理自己创建的临时资源。Node 边缘测试对照每个已登记方法。

Playwright 使用独立的回环服务与已构建边缘资源，需提供 PLAYWRIGHT、LAB_DB、PORTAL_MAILBOX、TEST_PORTAL、PORTAL_ORIGIN、TEST_HUB、CONSOLE_ORIGIN、BOOTSTRAP_KEY、REVIEWER 和 READER。只用隔离身份。REVIEWER 有品牌读取及发布权限，READER 有目录和客户只读权限且没有 PII 权限。先通过运营页配置真实节点组与至少一个包含 1 个月和 12 个月的上架方案。依次执行 node tests/portal-flows.mjs、node tests/portal-commerce.mjs、node tests/portal-matrix.mjs、node tests/portal-recovery.mjs 和 node tests/portal-ops-layout.mjs。前两者验证账户、交互和运营变更。矩阵覆盖 3 种语言、2 种主题和 3 种宽度下的 9 个页面，恢复脚本验证断网分包重试、键盘与 RTL。既有控制台脚本使用商业开关关闭的独立实例。
