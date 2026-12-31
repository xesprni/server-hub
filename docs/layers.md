# 分层与持久化

## 代码边界

Hub 用 Axum、SeaORM 1.1.20 和 PostgreSQL 18。SQLx 0.8.6 负责底层连接池、连接选项与现有迁移账本。SeaORM 直接接入同一个异步池，支持本项目实际使用的复合主键、数组、JSONB、事务、行锁、冲突处理和批量插入。保留前 12 个 SQL 迁移，新增 0013 至 0016，记录监控游标、通道状态、核验约束和独立展示授权。通用实体不派生对外序列化。通过显式字段投影提供领域数据，不自动重建表。

| 层 | 位置与责任 |
| --- | --- |
| 组合入口 | hub-api/src/main.rs 装配监听、CORS、超时、并发上限和后台服务。入口看不到 SQL 和 ORM 实体 |
| HTTP 和 WS | hub-api/src/controller/mod.rs 装配路由。input.rs 解析路径、查询、请求体和凭据。agent.rs 处理消息协议，node.rs 处理握手和帧，download.rs 与 formats.rs 转换客户端配置。output.rs 保护管理端响应 |
| 应用服务 | hub-api/src/service/mod.rs 的 Hub::execute 负责鉴权、命令幂等、审计和提交或回滚。accounts、hosts、agent、nodes、subscriptions、traffic、transfers、upgrades、monitoring 和 release 目录按业务执行。inspection.rs 核验未知任务，sync.rs 组织按主机代次分批归档。background.rs 编排调度、重试与保留期 |
| 领域 | hub-api/src/domain 下的 identity、subscription、rollout、metrics、rate、models 定义权限求交、部分更新、审批状态、逐机失败策略、加权归档、限流状态与领域记录。没有 Axum、ORM 和网络依赖 |
| 仓储 | hub-api/src/repository 的 Store 和 Tx 封装连接与事务句柄。entity 内 28 张表和两个只读视图由 DeriveEntityModel 映射。仓储按模块实现查询、持久化和到领域记录的映射。只有该目录导入 SeaORM 或 SQLx |
| 外部适配 | hub-api/src/integration/worker.rs 与 mail.rs 分别处理监控 HTTP 和 SMTP。后台任务在调用外部接口时不持有批量写入事务，时间与接收人来自配置 |
| 管理界面 | console/src 的 TSX 只渲染和处理交互。hooks 管理页面、文件与监控状态，client/actions.ts 和 client/forms.ts 组织请求，api.ts 和 transfer.ts 执行通信与分片。菜单不作为安全边界 |
| Agent | agent/src/main.rs 负责进程生命周期。client.rs 处理出站消息，policy.rs 校验本地配置与上限，tasks.rs 调度操作，journal.rs 维护身份、回执和崩溃标记。原有文件、监控、制品和驱动适配器继续独立 |
| 监控 | monitor-worker/src/ingress.rs 通过 workers-rs 处理外部协议、来源、认证和流式限长。index.js 只派发内部对象请求。src/alerts.rs、src/budget.rs 归约故障与恢复并约束采样。service/monitor.js 组织 domain/metrics.js、checkpoint.js、resources.js 与 Rust WASM 调用。service/delivery.js 管理即时告警和待补录队列，maintenance.js 和 events.js 处理清理和历史兼容。integration/live.js 负责连接投递，notifications.js 负责独立通知。repository/state.js 封装 DO 存储，repository/schema.js 和 history.js 通过 Drizzle 0.45.4 访问 D1 |

## 请求追踪

以 POST /subscriptions 创建含两个授权节点的订阅为例。使用隔离运维密钥，不传业务用户或节点凭据。

1. console/src/forms.tsx 收集输入，hooks/useForms.ts 调用 client/forms.ts 的 submit 将列表和数值转为 JSON，api.ts 的 request 携带管理会话。
2. hub-api/src/controller/mod.rs 的 routes 和 admin 接收请求。controller/input.rs 的 request、credential 和 target 负责格式、凭据摘要和脱敏审计目标。
3. service/mod.rs 的 Hub::execute 开启工作单元，repository/identity.rs 的 Tx::identify 联查有效主体与角色。服务层 run_command、dispatch 分发到 service/subscriptions.rs 的 manage 与 save，检查独立授权，拒绝受限流水线跨域调用。
4. domain/subscription.rs 的 Subscription::parse 负责合并可编辑字段，拒绝重复节点、负数和不合法的周期。repository/servers.rs 的 known_nodes 一次确认节点存在。服务层分别生成一次下载令牌和独立协议身份。
5. repository/subscriptions_repo.rs 的 Tx::save_subscription 构建 repository/entity/subscriptions.rs 的 ActiveModel，调用 Entity::insert 或 update。下载令牌仅以摘要入库，节点协议 UUID 需要可恢复，须保护磁盘和备份。服务层把审计和业务写入一起提交。失败则回滚，再用独立写入记录拒绝事件。
6. controller/output.rs 的 admin 仅允许签发动作返回根级一次凭据。普通列表由白名单投影生成，不暴露下载摘要和协议身份。无流量授权的账号不获得 up、down。节点协议帧和订阅配置使用各自的授权与展示器。

其他真实链路包括以下几条。

- service/agent.rs 的 receipt 锁定该主机任务，校验整批清单、登记结果与审计，再调用 repository/inventory.rs 的 inventory。冲突或不合法条目不会只留下成功状态。
- service/release/planning.rs 的 snapshot 通过 fleet、targets、linked_nodes 预取集合，依原顺序组成目标快照。workflow.rs 调用 domain/rollout.rs 的 next、approval_state 和 is_healthy，经 repository/rollouts.rs、jobs.rs 批量锁定目标并只调度当前主机。
- service/nodes.rs 的 panel 在同一事务内执行节点鉴权、应用授权确认、service/traffic.rs 的 report、计量和心跳。repository/meter.rs 使用 reports 的冲突键、订阅有序行锁和 usage 批量插入。node_snapshot 在一次事务中读取所有关联节点与授权，提交后才经控制器发送帧。
- service/background.rs 独立调度发布超时、邮件、访问撤销、监控配置和归档。service/sync.rs 按主机和游标分组请求监控端，每批最多 30 台，按页读取。repository/monitor.rs 的 ingest 和 archive 使用 SeaORM 分批写入，小时汇总和游标共同提交。增量覆盖同一 UTC 窗口。后台查询数可随主机批次、时间窗口和分页数增长。
- repository/files.rs 联查传输步骤与任务，传输元数据、分片任务按同一事务提交。repository/batches.rs 维护升级进度与失败状态。repository/maintenance.rs 用条件更新和删除维护过期记录。

## 手写数据库语句清单

除迁移、建库权限脚本和隔离测试的观测或造数语句外，PostgreSQL 应用层保留以下十个静态 SQL 文件、一条锁语句、一次时钟读取、一个复合游标表达式及两条固定关联谓词，均限制在 hub-api/src/repository。值参数由 Statement::from_sql_and_values 绑定。没有拼接用户输入的 SQL、表名或排序表达式。

| 位置 | 保留原因 |
| --- | --- |
| mod.rs 的 Tx::serialize | pg_advisory_xact_lock 对尚不存在的命令键、队列配额、策略或批次做事务级互斥，避免先查后写竞态 |
| meter.rs 的 billing_time | 重置读取数据库实际时钟值，避免长事务开始时间冒充锁定后时刻。配额列表的三列元组游标绑定三个参数，防止同秒漏项 |
| sql/charge.sql | 节点身份用共享锁，应用内核回执才用排他锁。旧事件先取原摘要，订阅按序锁定后才取数据库时钟及报告序号。相同事件并发插入冲突后在下一语句用 ORM 复核内容。入账仍由 SeaORM 批量执行 |
| sql/inventory.sql | jsonb_array_elements 将清单展开为一次 upsert。来源漂移或已就绪引擎确认实例消失时递增修订并撤销接管 |
| sql/activate.sql | JSONB 快照、发布基线和目标节点成员关系共同判定就绪，和通信时间原子更新 |
| sql/download.sql | 授权视图、有效期、余额和过滤后的节点聚合必须读取同一 MVCC 快照 |
| sql/subscriptions.sql | 按直接节点、组、实效回执和时间边界计算待同步集合，在单条查询内按权限裁剪字段 |
| sql/traffic.sql | 按订阅和节点合计、时间半开区间和 FILTER 统计缺事件号报告，避免读取明细后逐条汇总 |
| sql/quota.sql | 一次 INSERT SELECT 为达到配额的订阅按周期与手动重置边界去重 |
| sql/timeline.sql | generate_series 与小时记录左连接，填补缺测而不伪造成功或失败 |
| sql/claim_mail.sql | FOR UPDATE SKIP LOCKED 与 UPDATE RETURNING 同时领取并记录限时租约，防止多消费者重复发送 |
| sql/mail_results.sql | jsonb_to_recordset 按每一封确认及时回写投递结果，按尝试号避免过时回执覆盖新状态 |

权限列表使用 SeaORM 的关联子查询、数组和 JSON 运算符。普通角色、会话、主机、任务、发布、锁、审批、订阅、机器、节点、传输、批次及监控事件均走对应仓储与实体映射。按订阅创建、清单回执、发布锁冲突、混合越权上报和拒绝审计的真实数据库断言见 tests/persistence.py。

D1 由 Drizzle 管理五张表。monitor-worker/repository/history.js 保留按主机时间窗、身份代次及键集展开的 JSON 查询，增量事件序号连接、有限批次升级与清理，以及旧版投递队列的重试和死信表达式。新告警在 DO 保存渠道租约和确认结果，在 D1 恢复后按事件 ID 补录。未把接收地址、令牌或凭据存进投递事件。关键外部入口、采样预算、地区和离线判断、告警阈值、恢复和投递结果判定在 src/ingress.rs、alerts.rs、budget.rs 和 lib.rs。JS 保留 DO 生命周期、WebSocket、D1、通知传输和编排，不能称为纯 Rust 实现。

repository/monitor.rs 里两条 Expr::cust 仅表达按主机当前代次关联筛选的 EXISTS 固定谓词，均无参数。主机名、时间、来源等值由独立 ORM 条件绑定。业务层 inspection.rs 只接受当前权限与绑定下的新鲜只读核验，repository/jobs.rs 保存必要版本摘要和关联任务，未持久化第二份文件内容。service/agent.rs 对过时发现和错误文件元数据给出终态确认。

## 复核与计量

运行 `python3 tests/layers.py` 检查导入边界、数据库语句、实体序列化与前端职责。它是静态检查，不能证明运行时行为，需配合 `python3 tests/persistence.py` 和 `python3 tests/permissions.py`。另见[测试前提与数字](verification.md)。

使用已开启 pg_stat_statements 的专用本地 PostgreSQL 18，确保只有被测服务连接且使用 hub_app。关闭监控配置，设置 SYNC_SECONDS=1800，依次执行 `python3 tests/query_count.py`、`node tests/node_queries.mjs`。计数限定当前数据库与应用角色的顶层语句，排除事务控制、观测查询和每秒一次的过期发布扫描。1 与 30 个目标对照测得清单回执 8/8、策略 6/6、预览 7/7、机器 WS 6/6、无配额计量 3/3。清单回执多一轮授权复核及集合式失效传输确认，与目标数量无关。多两次机器身份读取用于正确区分无成员与无效凭据。归档和分片按分页或批次增加调用量。

## 并发边界

- 分片写入从 controller/mod.rs 经 Hub::execute、service/transfers.rs 的 manage、repository/files.rs 的 transfer_identity 和 transfer，最终调用 repository/jobs.rs 的 enqueue 与 repository/files.rs 的 track_part 保存任务和关联。先无锁读取不可变的归属，再按主机、实例、传输的顺序加锁。管理员作废只走主机与传输。service/agent.rs 先核实心跳和任务归属，只有当前已下发任务能应用结果。摘要、挑战和实际观测由 inspection.rs 判定。
- 实时访问和历史查询的远端调用在数据库事务之外。service/sync.rs 的 import_events 以 200 个序号为一组，先取新组，每组每次最多 8 页。API 回来后重新按主机名序锁定并核对代次，事件和水位在同一事务内写入。分批读取结束前未完成的主机不会推进小时游标。
- deploy/node-journal.go 仅操作本机私有队列。deploy/node-report.go 分类服务端响应，所有外呼和重试等待均在文件锁之外。Hub 的接收路径在 service/traffic.rs 处理规则，repository/meter.rs 与 sql/charge.sql 保证入账唯一性。
