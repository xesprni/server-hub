# 分流方案与订阅

空库首次引导后可在控制台直接编辑[默认来源、方案和策略组](routing-defaults.md)。这些定义只在安装时写入。已有配置、历史或删除记录的库保留原状。

自定义出口、授权节点和测速参数见[方案策略组](routing-groups.md)。部署时执行[数据库引导或迁移](database.md)并核对运行角色授权。未配置来源或模板可独立启动。GET /subscribe/{token} 继续处理旧节点订阅。分流入口均不含版本段，完整清单在 tests/routes.tsv。

## 部署与权限

- ROUTING_PUBLIC_ORIGIN 设置无路径、无凭据、无尾斜线的 HTTPS 来源，开发环境可使用 HTTP 回环地址。ROUTING_SIGNING_KEY 使用受控密钥管理器生成的 32 字节随机值，编码为 64 位十六进制。所有实例使用相同值，重启保持稳定。不要使用数据库字段、下载令牌或固定示例值。未配置时不得签发合并链接、导入模板或签署受限确认。Portal 的 `PORTAL_ORIGIN` 在 Release 构建必须使用 HTTPS，包括回环地址。HTTP 例外仅限 `local-mailbox` 调试构建、非生产环境、回环监听和 `127.0.0.1` 来源。反向代理与观测端应遮蔽完整下载和依赖路径，不记录请求体或缓存私有响应。
- 子资源由服务端密钥和 HMAC-SHA256 签署，同时绑定链接、修订、内容和位置。旧摘要签名不再接受。协调所有实例同时切换密钥。轮换后原依赖全部失效，已有普通主链接可重新获取新引用。模板和受限方案需由授权人员重新导入与确认。重签前不提供回退。密钥轮换不改变节点凭据。下载主配置和依赖时仍在编译前后核对持有人、方案、来源以及订阅的状态和授权，无法回收已经保存到客户端的文件。
- routing-read 只读组内定义与脱敏预览，routing 编辑组内方案、导入本地模板及管理个人链接，routing-sources 可管理组内来源，并只读查看同组方案及脱敏预览。单独持有 routing-sources 不允许写入方案或签发链接。admin 可管理全局来源。合并下发另需 subscriptions。按业务组、启停、余额、过期、授权、节点就绪状态筛选。禁止跨组或带流水线范围执行。菜单不是权限边界。
- ROUTING_ALLOWED_REPOS 可限制来源。若启用白名单，完整默认值需包含 `v2fly/domain-list-community,felixonmars/dnsmasq-china-list,gaoyifan/china-operator-ip,api.routeviews.org/guest`。访客与认证模式使用相同的来源标识。下载器只访问固定 HTTPS 主机的公网 IPv4 地址，不使用代理或重定向。允许 api.github.com、codeload.github.com、raw.githubusercontent.com 和 api.routeviews.org 出站。GitHub 请求不携带凭据，校验 Git 树、blob、归档路径、包含关系和资源预算。ROUTING_TRACE=1 仅用于隔离环境，记录公开请求路径。
- 重新验证仍获授权的主件若在编译期间遇到方案版本变化，可返回 503 和 Retry-After。已过期、已撤权的链接与旧签名子件仍拒绝访问。

## RouteViews 出站配额

- [官方 API](https://api.routeviews.org/docs/#access)允许无密钥访客每秒 1 次。默认无需配置。可选的 `ROUTEVIEWS_API_KEY` 仅由经 PeeringDB 验证的用户在 [RouteViews 管理页](https://api.routeviews.org/member-area/key-management)取得，作为秘密配置仅注入 Hub 运行进程。禁止使用 PeeringDB 登录凭据。不要写入仓库、构建参数、客户端配置、日志或共享诊断输出。
- 认证请求上限每秒 10 次。服务只在 `https://api.routeviews.org/asn/<数字>` 发送敏感的 `Api-Key` 请求头。无效密钥或重定向均报错，不降级为访客。检查权限后再手动同步。
- 共用同一 PostgreSQL 数据库的进程共享一个出站窗口，访客和认证均串行，完成后分别至少等待 1,100 和 110 毫秒。仅请求时分配租约，外发和等待时不占用事务。请求预算 25 秒，异常退出后 35 秒租约到期。来源自身同步标志另按原有超时恢复。系统窗口只在首次观测请求时写入，使用保留的来源编号 0，无密钥、URL 或原料。
- 429 和带配额信号的 403 共享冷却。取 Retry-After、有效的主限额重置时间和递增退避中的较晚时间。没有有效时间时默认至少 60 秒。等待中的请求会停止，按控制台显示的时间重新同步。不会消耗 GitHub 的独立限额。使用不同数据库、同一 NAT 或其他工具共用密钥时，需要运营方另行协调全局配额。

## 来源与本地导入

默认输入见[独立来源表](routing-defaults.md)。手工来源可验证 V2Fly 的 data 目录、公开单文件、RouteViews 的数字 AS 或已核权的兼容集合。V2Fly 支持精确域名、后缀、关键词、正则、include 和属性筛选。MetaCubeX 取 geosite/classical 与 geoip/classical 的 list。通用 classical 支持 list 和仅含 payload 标量数组的 YAML。普通来源独立手动更新或每 6、12、24 小时检查。受限与混合材料按默认分流说明单独管理。失败保留旧版。停用阻止关联下发。回滚仅限同仓同目录同适配器，恢复版本并暂停定时检查。编辑与删除校验影响证明、修订和权限。仍被引用时不能删除。父组差异包含展开顺序。快照及历史需独立规划容量。

不导入文件时即可在「新建方案」选择来源与集合。需要外部模板时选定业务组和客户端，在选择集合前打开「从本机导入方案模板」，选择 JSON 文件，输入从独立可信渠道获得的内容摘要，绑定有权使用的来源，核实授权，明确点击导入。文件只进入草稿。系统不自动下载或启动文件。GET /routing/definitions 保持空目录，禁止脚本、未知字段、跨组引用和带入旧裁决。示例见 examples/routing-local.json，使用自有样例文件 rules.list。仓库仅随附默认数据包列出的公有材料，不含用户数据或用户导入的模板。

POST /routing/import 接受 group、package、expected、bindings 与 confirmed。package 为 schema=1、payload 和 sha256。payload 使用方案结构。sha256 是递归按键排序、无空格、UTF-8 JSON 的 SHA-256，expected 须与之相同。来源按数组位置绑定。metadata 位于 profile 的 source、revision、license。导入后服务端签署来源记录。许可和来源真实性仍需独立核验。文件只表示输入，不授予任何访问权。协议与适用边界见根目录 THIRD_PARTY_NOTICES.md。

## 校验、确认和下发

方案按本地覆盖、增补、可选精确例外、模板条件、按序来源及终结出口匹配。普通拒绝 UDP 443 位于本地与项目条件之后。跨类型冲突可显式选择较具体域名，仅把该条件移至覆盖它的较宽匹配之前。用户未选择时遵循原顺序。外部组合可引用完整重叠集合、定义有序传输分支、优先项目项与内联条件。普通规则和合并下发分别处理。上限为 32 来源、128 集合、512 条本地与增补、350000 条规则和 768 段。

POST /routing/preview 返回 health、versions、冲突、限制、适配和脱敏内容。health 的 state 为 blocked、limited、pending（等待原始来源）、restricted（等待下发权利核验）或 ready，另列 blocking、excluded、converted、terminal、formats、deviceUnverified、mergedOnly。链接授权状态与完整性独立。受限方案可能将私有名称送到最终代理，或将原代理流量转至后续直连。Shadowrocket 仅经结构与静态解析，未真机导入。Mihomo 使用 ASN 时客户端需有可用数据。

未核准表达式默认阻断。有限域名语言只在可完整展开时转换。域名后缀覆盖要求同一集合及可证明的末尾字面边界。末组未参与传输分支且与最终出口一致时可显式启用终结覆盖。排除或终结覆盖方案不可单发 LIST。手工转换只能选择原正则已匹配的单一精确域名。选择键按实际来源、血缘、版本、路径、目标及条件生成，原有字面键需清除并重新审查。排除与手工转换均需先解决冲突，再明确接受当前预览的 reviewProof，将其作为 spec.accepted 重新校验。来源修订、排序、角色、出口、覆盖、替代、方案修订等变化均需重审。历史模板缺少绑定时可读取，不能直接继续下发。受限签发、轮换或启用还需传当前预览的 deliveryProof 至 review。服务器始终复算。

仅规则支持 Mihomo classical、纯域名 domain、Shadowrocket LIST 和全拒绝广告模块。模块处理 IP 地址族和 no-resolve，仅对可能命中精确例外的位置附加守卫，输出上限 12 MiB。合并输出为 YAML 或 CONF。链接只在首次签发或轮换后显示一次。定时检查和链接启停相互独立。详情见 tests/routing_review.py、routing_access.py、routing_sources.py 和 routing_triad.py。测试只能在专用回环实例、临时数据库和合成授权中执行。
