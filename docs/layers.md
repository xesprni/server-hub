# 业务模块与持久化

Hub 的模块以业务命名。客户门户、商业域和两条迁移链见[门户边界](portal.md)。Hub 用 Axum、SeaORM 1.1.20 和 PostgreSQL 18，SQLx 0.8.6 负责连接池和迁移账本。原有 16 个迁移按原顺序执行，0017 增加分流能力，0022 与 0023 追加服务访问和计费窗口。0024 建立节点多分组、策略修订和订阅配置，0025 在保留购买快照的前提下按当前成员核验交付状态。0026 加固成员投影与约束并记录重同步冷却时间。0027 仅为同时迁移成员和方案范围的托管服务保留原购买版本校验。实体不派生对外序列化。以下 Hub 路径均相对 hub-api/src。

两个后端的 repository 都调用独立的 hub-database 基础设施包。config 只解析受限连接配置，guard 管理直连、锁和事务边界，history 管理两条编译期迁移，privileges 管理角色、授权和初始管理员，verify 检查对象和权限。业务模块和无数据库依赖的 shared 不引用这些适配器。[引导运行说明](database.md)列出权限和失败行为。

## 入口与接口

main.rs 处理配置、监听、CORS、超时、并发限制和依赖注入。lib.rs 合并各模块的 routes，展示页独立监听。background.rs 调度后台作业。controller/mod.rs 的 admin 把模块的 Action 绑定到 HTTP 方法与路径，handle 提取参数与凭据，input.rs 生成脱敏审计目标，output.rs 只允许签发操作在根级返回指定字段。

service/mod.rs 的 Hub::execute 和 run_command 管理凭据、限速、权限范围、命令幂等、审计、提交与回滚。模块在各自 mod.rs 的 Action 声明可接受的操作及校验、签发、幂等和失效策略，默认不开放。成功时审计与业务写入一起提交，提交后按需调用注入的 access_changed。拒绝时回滚，符合条件的失败审计再独立写入。远端监控请求由 Monitoring::execute 选择独立的鉴权与事务路径。

模块间使用 mod.rs 声明的能力 trait 和明确公开的领域记录或用例。多个 trait 可作用在同一个借用的 Tx 上，调用方控制事务边界。私有仓储方法用 pub(in crate::模块) 或更小范围，SQL、实体和连接只在 repository 内使用。hosts::scope 仅提供用于子查询和过滤的表达式，供其他仓储在分页之前裁剪可见范围。共享 repository 封装连接、事务、静态参数绑定、错误转换、审计与幂等键。共享 domain 保留 Actor、命令与审计契约、错误、输入校验和限速。

| 模块 | 职责 | 直接依赖的业务模块 |
| --- | --- | --- |
| commerce | 目录、品牌、客户、财务、通道与履约进程。独立履约身份只持有交付函数执行权 | registry、routing |
| accounts | 会话、主体、角色、授权和实时失效序号。Credentials 是共享鉴权端口 | 无 |
| hosts | 主机、注册、实例、授权求交、部署锁、监控代次和游标 | accounts |
| registry | 节点与机器注册表、身份锁、授权快照和联系时间 | hosts |
| billing | 订阅、下载格式、用量重置、报告、配额与入账 | registry |
| routing | [上游验证、组合决策、可撤销下发与客户端转换](routing.md) | accounts、billing |
| tasks | 任务队列、执行核验、写入互斥、文件分片和升级批次 | accounts、hosts |
| release | 制品与策略、计划、审批、逐机执行、失败恢复和超时处理 | accounts、hosts、registry、tasks |
| monitoring | 规则、聚合、历史、告警、邮件与 Worker 通信 | accounts、hosts |
| display | 只读授权、脱敏投影与独立 WS 监听 | hosts、monitoring |
| nodes | 节点管理、部署水位、面板协议与 WS | hosts、registry、billing、release |
| probes | 主机管理与接管、探针注册、轮询、结果回执等跨模块用例 | accounts、hosts、registry、tasks、release、monitoring |

## 请求追踪

1. POST /subscriptions 经 billing/routes.rs 的 routes 和 controller::handle 进入 Hub::execute。accounts/repository/identity.rs 的 Credentials::identify 读取主体和角色。billing/mod.rs 的 Billing::run 调用 billing/subscriptions.rs 的 manage、save，在 billing/domain/subscription.rs 执行 Subscription::parse。registry/mod.rs 的 NodeCatalog::known_nodes 由 registry/repository/servers.rs 批量检查节点。billing/repository/subscriptions_repo.rs 的 Tx::save_subscription 通过本模块 entity/subscriptions.rs 保存记录。下载密钥只存摘要，节点凭据需可恢复。列表按 traffic 权限裁剪。
2. POST /api/server/report 经 nodes/routes.rs 的 rest 进入 nodes/panel.rs 的 Hub::panel。registry 的 Gateway::servers 先核对身份，必要时 Gateway::applied 写入内核回执。billing/traffic.rs 的 report 校验用量，billing/repository/meter.rs 的 Tx::remember_report 绑定 charge.sql，按订阅编号有序锁定并取得报告号。新事件才由 Tx::charge 批量写入 usage，重复事件校验摘要。必要的 Gateway::activate 与计量一起提交。WS 的 Hub::node_snapshot 在一次事务内取授权与节点，提交后发送帧。
3. POST /agent/result 经 probes/routes.rs 的 receipt 到 probes/agent.rs 的 Hub::receipt。先校验心跳，经 tasks::Queue::lock_task 按主机锁任务，原始操作仍须通过当前授权。清单由 hosts::Inventory::inventory 写入，tasks::TransferLifecycle::cancel_stale_parts 取消失效分片。发布结果则由 release 的 advance 或 recovery::observed 处理，复核版本、保存进度，只调度当前主机。回执、审计和关联更新共用事务。
4. POST /releases 的快照由 release/service/planning.rs 的 snapshot、prepare 预取主机、实例与节点。workflow.rs 的 start、lock 调用 tasks::WriteFence::fence_writes 和 hosts::InstanceLocks，按主机名有序锁定实例。release/interruption.rs 的 expire_deployments 先按任务编号锁定到期任务，再锁发布记录并核实最后一步，不因超时直接解锁。

5. POST /routing/links 经 routing/routes.rs、Routing::run 和 routing/service.rs 的 change，按授权读取方案和来源，billing::select 结合余额视图及 registry::DownloadNodes 检查节点。GET /routing/download/{token} 和受保护的引用经 routing/download.rs 读取可重复读快照，复查签发人、方案、来源和合并订阅。同一次下载中的重复条件归属与最终顺序由 routing/domain/combine.rs 决定。原订阅格式和链接仍由 billing 处理。

## 其他运行单元

- agent/src/main.rs 负责进程生命周期。control/client.rs 负责注册、轮询、回执，control/mod.rs 先检查策略和任务日志再调用执行模块。files 处理目录、文件与暂存，discovery 维护实例发现，monitoring 负责指标、诊断与采样传输，release 负责生命周期、制品、恢复与升级。policy 维护配置和绑定摘要，driver 与 journal 封装本地进程和耐久写入。shared/src/task.rs 和 files.rs 只放两端复用的协议及校验。
- monitor-worker/src/ingress.rs 校验外部方法、来源、认证和流式大小，limits.rs 定义长度规则，alerts 和 budget 执行状态归约及预算判断。index.js 装配本地 Durable Object 路由与定时任务。live 管理一次性授权、撤权与 WS，sampling 处理配置、时间窗与采样，archive 管理查询与历史，alerts 管理投递、重试和旧队列。sampling/repository/state.js 将主机状态和告警任务原子写入 DO，提交后才广播。live/repository/tickets.js 管理访问票据。archive/repository/history.js 和 alerts/repository/leases.js 通过共享 schema 使用 Drizzle 0.45.4 访问 D1。WASM 和 JS 共同构成 Worker。
- console/src 的组件负责渲染与交互，hooks 维护页面状态，client/actions.ts、client/forms.ts 组织请求，api.ts 和 transfer.ts 执行通信与分片。菜单只控制显示，权限由服务端校验。

## 路由与边界复核

执行 `python3 tests/layers.py`。tests/boundaries.py 检查模块依赖方向、私有导入、跨层访问、环和违规样例。Rust 编译器还会检查模块可见性、trait 签名和借用边界。静态工具不能证明宏展开或运行时行为。tests/schema.py 对照 PostgreSQL 实际列和可空性，tests/paths.py 在隔离环境用无副作用的未知方法核对各路径 Allow（含自动 HEAD），检查负例。配置 MONITOR_URL 和 TEST_DISPLAY 可覆盖两个额外监听端。

tests/routes.tsv 每行记录监听端、显式方法和含前缀的完整路径，Hub、display、portal、独立 hook 和 Worker 五个监听端都从根挂载。测试拒绝未识别的嵌套挂载。可在仓库根目录复现本次路由对照，基线只需导出源文件。纯重构截止点 a26634eb 保持原路由。后续增加分流、商业运营和门户的方法与路径。

```sh
baseline=$(mktemp -d)
git archive edd83f04f3e37ace669e1562b2b963d88030cd3b hub-api/src monitor-worker/src | tar -xf - -C "$baseline"
python3 tests/routes.py "$baseline" > "$baseline/before.tsv"
python3 tests/routes.py > "$baseline/after.tsv"
diff -u "$baseline/before.tsv" "$baseline/after.tsv"
```

## 手写数据库语句清单

除迁移、建库权限脚本和隔离测试的观测或造数语句外，商业模块通过 repository 中参数化函数调用定义事务边界。原 Hub 业务保留以下十个静态 SQL 文件、一条锁语句、一次时钟读取、一个复合游标表达式及两条固定关联谓词，均限制在各自的 repository 目录。值参数由 Statement::from_sql_and_values 绑定。没有拼接用户输入的 SQL、表名或排序表达式。

| 位置 | 保留原因 |
| --- | --- |
| repository/mod.rs 的 Tx::serialize | pg_advisory_xact_lock 对尚不存在的命令键、队列配额、策略或批次做事务级互斥，避免先查后写竞态 |
| billing/repository/meter.rs 的 billing_time | 重置读取数据库实际时钟值，避免长事务开始时间冒充锁定后时刻。配额列表的三列元组游标绑定三个参数，防止同秒漏项 |
| billing/repository/sql/charge.sql | 节点身份用共享锁，应用内核回执才用排他锁。旧事件先取原摘要，订阅按序锁定后才取数据库时钟及报告序号。相同事件并发插入冲突后在下一语句用 ORM 复核内容。入账仍由 SeaORM 批量执行 |
| hosts/repository/sql/inventory.sql | jsonb_array_elements 将清单展开为一次 upsert。来源漂移或已就绪引擎确认实例消失时递增修订并撤销接管 |
| registry/repository/sql/activate.sql | JSONB 快照、发布基线和目标节点成员关系共同判定就绪，和通信时间原子更新 |
| billing/repository/sql/download.sql | 授权视图、有效期、余额和过滤后的节点聚合必须读取同一 MVCC 快照 |
| billing/repository/sql/subscriptions.sql | 按直接节点、组、实效回执和时间边界计算待同步集合，在单条查询内按权限裁剪字段 |
| billing/repository/sql/traffic.sql | 按订阅和节点合计、时间半开区间和 FILTER 统计缺事件号报告，避免读取明细后逐条汇总 |
| billing/repository/sql/quota.sql | 一次 INSERT SELECT 为达到配额的订阅按周期与手动重置边界去重 |
| monitoring/repository/sql/timeline.sql | generate_series 与小时记录左连接，填补缺测而不伪造成功或失败 |
| monitoring/repository/sql/claim_mail.sql | FOR UPDATE SKIP LOCKED 与 UPDATE RETURNING 同时领取并记录限时租约，防止多消费者重复发送 |
| monitoring/repository/sql/mail_results.sql | jsonb_to_recordset 按每一封确认及时回写投递结果，按尝试号避免过时回执覆盖新状态 |

权限列表使用 SeaORM 的关联子查询、数组和 JSON 运算符。普通角色、会话、主机、任务、发布、锁、审批、订阅、机器、节点、传输、批次及监控事件均走对应仓储与实体映射。按订阅创建、清单回执、发布锁冲突、混合越权上报和拒绝审计的真实数据库断言见 tests/persistence.py。

D1 由 Drizzle 管理五张表。monitor-worker/archive/repository/history.js 和 alerts/repository/leases.js 保留按主机时间窗、身份代次及键集展开的 JSON 查询，增量事件序号连接、有限批次升级与清理，以及旧版投递队列的重试和死信表达式。新告警在 DO 保存渠道租约和确认结果，在 D1 恢复后按事件 ID 补录。未把接收地址、令牌或凭据存进投递事件。关键外部入口、采样预算、地区和离线判断、告警阈值、恢复和投递结果判定在 src/ingress.rs、alerts、budget.rs 和 limits.rs。JS 保留 DO 生命周期、WebSocket、D1、通知传输和编排，不能称为纯 Rust 实现。

monitoring/repository/monitor.rs 的两条 Expr::cust 仅将当前表的 JSON 代次解析为整数并兼容旧记录。hosts/repository/scope.rs 的 current_epoch 使用实体列构造关联条件。主机名、时间、来源等值由独立 ORM 条件绑定。tasks/inspection.rs 只接受当前权限与绑定下的新鲜只读核验，tasks/repository/jobs.rs 保存必要版本摘要和关联任务，未持久化第二份文件内容。probes/agent.rs 对过时发现和错误文件元数据给出终态确认。

## 复核与计量

运行 `python3 tests/layers.py` 检查导入边界、数据库语句、实体序列化与前端职责。它是静态检查，不能证明运行时行为，需配合 `python3 tests/persistence.py` 和 `python3 tests/permissions.py`。另见[测试前提与数字](verification.md)。

使用已开启 pg_stat_statements 的专用本地 PostgreSQL 18，确保只有被测服务连接且使用 hub_app。关闭监控配置，设置 SYNC_SECONDS=1800，依次执行 `python3 tests/query_count.py`、`node tests/node_queries.mjs`。计数限定当前数据库与应用角色的顶层语句，排除事务控制、观测查询和每秒一次的过期发布扫描。1 与 30 个目标对照测得清单回执 8/8、策略 6/6、预览 7/7、机器 WS 6/6、无配额计量 3/3。清单回执多一轮授权复核及集合式失效传输确认，与目标数量无关。多两次机器身份读取用于正确区分无成员与无效凭据。归档和分片按分页或批次增加调用量。

## 并发边界

- 分片写入从 controller/mod.rs 经 Hub::execute、tasks/transfers.rs 的 manage、tasks/repository/files.rs 的 transfer_identity 和 transfer，最终调用 tasks/repository/jobs.rs 的 enqueue 与 tasks/repository/files.rs 的 track_part 保存任务和关联。先无锁读取不可变的归属，再按主机、实例、传输的顺序加锁。管理员作废只走主机与传输。probes/agent.rs 先核实心跳和任务归属，只有当前已下发任务能应用结果。摘要、挑战和实际观测由 inspection.rs 判定。
- 实时访问和历史查询的远端调用在数据库事务之外。monitoring/sync.rs 的 import_events 以 200 个序号为一组，先取新组，每组每次最多 8 页。API 回来后重新按主机名序锁定并核对代次，事件和水位在同一事务内写入。分批读取结束前未完成的主机不会推进小时游标。
- deploy/node-journal.go 仅操作本机私有队列。deploy/node-report.go 分类服务端响应，所有外呼和重试等待均在文件锁之外。Hub 的接收路径在 billing/traffic.rs 处理规则，billing/repository/meter.rs 与 billing/repository/sql/charge.sql 保证入账唯一性。

## 门户结算分层

| 一级业务模块 | 责任 |
| --- | --- |
| site、catalog、i18n | 发布投影、目录和语言回退 |
| auth、account | 挑战、会话、交易凭据与资料 |
| cart、orders | 购物车修订、下单校验、历史快照与取消 |
| payments | PaymentProvider 策略、独立入口、验签、外部查单和退款。开发模拟实现仅存在于调试特性下 |
| wallet、fulfillment | 本人余额、账本、服务与续费信息。真正的交付进程由内网 Hub 管理 |

命令通过 SeaORM 工作单元绑定参数，进入限定 search_path 的订单与账务函数。行为以[收款流程](payments.md)为准。shared 的可选 payment-vault 只封装认证加密与密钥版本选择。SQLx 迁移后，迁移进程验证业务实体存在。tests/schema.py 与 tests/shop_layers.py 分别核对列、权限边界和监听器。
