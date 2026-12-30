# 分层与持久化

## 代码边界

Hub 用 Axum、SeaORM 1.1.20 和 PostgreSQL 18。SQLx 0.8.6 负责底层连接池、连接选项与现有迁移账本。SeaORM 直接接入同一个异步池，支持本项目实际使用的复合主键、数组、JSONB、事务、行锁、冲突处理和批量插入。九个 SQL 迁移未修改，未通过模型自动重建库。

| 层 | 位置与责任 |
| --- | --- |
| 组合入口 | hub-api/src/main.rs 装配监听、CORS、超时、并发上限和后台服务。入口看不到 SQL 和 ORM 实体 |
| HTTP 和 WS | hub-api/src/controller/mod.rs 装配路由。input.rs 解析路径、查询、请求体和凭据。agent.rs 处理消息协议，node.rs 处理握手和帧，download.rs 与 formats.rs 转换客户端配置。output.rs 保护管理端响应 |
| 应用服务 | hub-api/src/service/mod.rs 的 Hub::execute 负责鉴权、命令幂等、审计和提交或回滚。accounts、hosts、agent、nodes、subscriptions、traffic、transfers、upgrades、monitoring 和 release 目录按业务执行。background.rs 处理归档、重试与保留期 |
| 领域 | hub-api/src/domain 下的 identity、subscription、rollout、metrics、models 定义权限求交、部分更新、审批状态、逐机失败策略、加权归档与领域记录。没有 Axum、ORM 和网络依赖 |
| 仓储 | hub-api/src/repository 的 Store 和 Tx 封装连接与事务句柄。entity 内 26 张表和两个只读视图由 DeriveEntityModel 映射。仓储按模块实现查询、持久化和到领域记录的映射。只有该目录导入 SeaORM 或 SQLx |
| 外部适配 | hub-api/src/integration/worker.rs 与 mail.rs 分别处理监控 HTTP 和 SMTP。后台任务在调用外部接口时不持有批量写入事务，时间与接收人来自配置 |
| 管理界面 | console/src 的 TSX 只渲染和处理交互。hooks 管理页面、文件与监控状态，client/actions.ts 和 client/forms.ts 组织请求，api.ts 和 transfer.ts 执行通信与分片。菜单不作为安全边界 |
| Agent | agent/src/main.rs 负责进程生命周期。client.rs 处理出站消息，policy.rs 校验本地配置与上限，tasks.rs 调度操作，journal.rs 维护身份、回执和崩溃标记。原有文件、监控、制品和驱动适配器继续独立 |
| 监控 | monitor-worker/index.js 处理协议与来源校验。service/monitor.js 调用 domain/metrics.js 和 Rust WASM 核心，integration/live.js 负责连接投递，notifications.js 负责独立通知。repository/state.js 封装 DO 存储，repository/schema.js 和 history.js 通过 Drizzle 0.45.4 访问 D1 |

## 请求追踪

以 POST /subscriptions 创建含两个授权节点的订阅为例。使用隔离运维密钥，不传业务用户或节点凭据。

1. console/src/forms.tsx 收集输入，client/forms.ts 的 submit 将列表和数值转为 JSON，api.ts 的 request 携带管理会话。
2. hub-api/src/controller/mod.rs 的 routes 和 admin 接收请求。controller/input.rs 的 request、credential 和 target 负责格式、凭据摘要和脱敏审计目标。
3. service/mod.rs 的 Hub::execute 开启工作单元，repository/identity.rs 的 Tx::identify 联查有效主体与角色。服务层 run_command、dispatch 分发到 service/subscriptions.rs 的 manage 与 save，检查独立授权，拒绝受限流水线跨域调用。
4. domain/subscription.rs 的 Subscription::parse 负责合并可编辑字段，拒绝重复节点、负数和不合法的周期。repository/servers.rs 的 known_nodes 一次确认节点存在。服务层分别生成一次下载令牌和独立协议身份。
5. repository/subscriptions_repo.rs 的 Tx::save_subscription 构建 repository/entity/subscriptions.rs 的 ActiveModel，调用 Entity::insert 或 update。下载令牌仅以摘要入库，节点协议 UUID 需要可恢复，须保护磁盘和备份。服务层把审计和业务写入一起提交。失败则回滚，再用独立写入记录拒绝事件。
6. controller/output.rs 的 admin 仅允许签发动作返回根级一次凭据。普通列表由白名单投影生成，不暴露下载摘要和协议身份。无流量授权的账号不获得 up、down。节点协议帧和订阅配置使用各自的授权与展示器。

其他真实链路包括以下几条。

- service/agent.rs 的 receipt 锁定该主机任务，校验整批清单、登记结果与审计，再调用 repository/fleet.rs 的 inventory。冲突或不合法条目不会只留下成功状态。
- service/release/planning.rs 的 snapshot 通过 fleet、targets、linked_nodes 预取集合，依原顺序组成目标快照。workflow.rs 调用 domain/rollout.rs 的 next、approval_state 和 is_healthy，经 repository/rollouts.rs、jobs.rs 批量锁定目标并只调度当前主机。
- service/nodes.rs 的 panel 在同一事务内执行节点鉴权、应用授权确认、service/traffic.rs 的 report、计量和心跳。repository/meter.rs 使用 reports 的冲突键、订阅有序行锁和 usage 批量插入。node_snapshot 在一次事务中读取所有关联节点与授权，提交后才经控制器发送帧。
- service/background.rs 按主机和游标分组请求监控端，每批最多 30 台，按页读取。repository/monitor.rs 的 ingest 和 archive 使用 SeaORM 分批写入，小时汇总和游标共同提交。增量覆盖同一 UTC 窗口。后台查询数可随主机批次、时间窗口和分页数增长。
- repository/files.rs 联查传输步骤与任务，传输元数据、分片任务按同一事务提交。repository/batches.rs 维护升级进度与失败状态。repository/maintenance.rs 用条件更新和删除维护过期记录。

## 手写数据库语句清单

除迁移、建库权限脚本和隔离测试的观测或造数语句外，PostgreSQL 应用层保留以下九个静态 SQL 文件与一条锁语句，均限制在 hub-api/src/repository。值参数由 Statement::from_sql_and_values 绑定。没有拼接用户输入的 SQL、表名或排序表达式。

| 位置 | 保留原因 |
| --- | --- |
| mod.rs 的 Tx::serialize | pg_advisory_xact_lock 对尚不存在的命令键、队列配额、策略或批次做事务级互斥，避免先查后写竞态 |
| sql/inventory.sql | jsonb_array_elements 将清单展开为一次 upsert。只在源指纹变化时递增修订并撤销接管 |
| sql/activate.sql | JSONB 快照、发布基线和目标节点成员关系共同判定就绪，和通信时间原子更新 |
| sql/download.sql | 授权视图、有效期、余额和过滤后的节点聚合必须读取同一 MVCC 快照 |
| sql/subscriptions.sql | 按直接节点、组、实效回执和时间边界计算待同步集合，在单条查询内按权限裁剪字段 |
| sql/traffic.sql | 按订阅和节点合计、时间半开区间和 FILTER 统计缺事件号报告，避免读取明细后逐条汇总 |
| sql/quota.sql | 一次 INSERT SELECT 为达到配额的订阅按周期与手动重置边界去重 |
| sql/timeline.sql | generate_series 与小时记录左连接，填补缺测而不伪造成功或失败 |
| sql/claim_mail.sql | FOR UPDATE SKIP LOCKED 与 UPDATE RETURNING 同时领取并记录限时租约，防止多消费者重复发送 |
| sql/mail_results.sql | jsonb_to_recordset 一次回写多项投递结果，按尝试号避免过时回执覆盖新状态 |

权限列表过滤使用 SeaORM 的关联子查询、PostgreSQL 数组和 JSON 运算符。D1 部分在 monitor-worker/repository/history.js 仅为分组取每台最近 200 条的窗口查询、按 rowid 每次最多 500 条的清理保留完整参数化 SQL 模板。其余为 Drizzle 表、条件、批量 upsert 和投递租约；冲突更新的 excluded 列和尝试数加一为固定表达式。Durable Object 键值存储不使用 SQL。

## 复核与计量

先准备本机专用 PostgreSQL 18 实例，在启动参数启用 shared_preload_libraries=pg_stat_statements 并在测试 hub 库启用同名扩展。数据库容器名以 hub-lab-layer- 开头。运行账户只使用生成的隔离凭据。LAB_CONTEXT 指定本机 Docker 上下文，默认 desktop-linux。TEST_HUB 默认回环端口 19818。以下测试禁止指向真实系统。

```sh
python3 tests/layers.py
cargo test --workspace --locked
python3 tests/persistence.py
python3 tests/query_count.py
node tests/node_queries.mjs
python3 tests/performance.py "$BASELINE_BINARY" target/debug/hub-api
```

设置 LAB_DB 为专用容器名，并提供该库测试环境的 DATABASE_URL 与 BOOTSTRAP_KEY。计数时关闭 MONITOR_URL 和并行压测，确保单一客户端。query_count.py 对旧版可用 PROFILE_BASELINE=1 仅记录计数。node_queries.mjs 可指定 LAB_DATABASE=bench_orm 及同库的 TEST_HUB。performance.py 为两个可信的同配置编译产物分别建隔离测试库、自动启动进程、交替压测并保留测试库。测试读取 pg_stat_statements 的前后差值，不重置服务器统计，排除观测本身、事务控制和连接设置。

| 路径 | 旧版 1 项 | 旧版 30 项 | 新版 1 项 | 新版 30 项 |
| --- | ---: | ---: | ---: | ---: |
| 清单回执 | 6 | 35 | 6 | 6 |
| 配置发布策略 | 6 | 35 | 6 | 6 |
| 预览发布 | 7 | 94 | 7 | 7 |
| 机器 WS 握手与首批快照 | 未单独计数 | 未单独计数 | 4 | 4 |
| 单节点汇报多订阅增量 | 未单独计数 | 未单独计数 | 5 | 5 |

计量样本未配置配额，计入配额告警时会增加一条集合写入。旧版与新版分别用同一机器的 debug 构建，两个独立空库，每版预热一轮，交替执行五轮，各轮 12 并发、400 次请求，包含 200 次同事件重放。各指标取五轮中位数。吞吐 1144.1 到 1127.3 次/秒（约下降 1.5%），P50 从 7.36 到 6.74 毫秒，P95 从 17.27 到 18.15 毫秒。次数减少不保证每类请求都更快。实测负载为短时本机数据，未声明长期性能提升。

真实回滚测试验证了清单回执失败、制品预检失败、发布锁唯一键冲突、未授权混合上报、外键失败、拒绝审计留存、重复回执、凭据与流量字段裁剪。CI 运行架构、单元及隔离 PostgreSQL 关键回归。D1 额外联调用 LAB_WRANGLER 指向已安装的本地 CLI，LAB_D1 指向仓库 .local 内专门的 Wrangler --persist-to 目录，MONITOR_URL 指向仅回环的 Worker，执行 `python3 tests/archive_batch.py`。本轮 1080 条近期行汇成 90 个小时记录、2160 份有效样本，迟到修正后字节总数从 10800 改为 10810，行数不变。
