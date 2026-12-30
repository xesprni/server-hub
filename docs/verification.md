# Server Hub 复验记录

本轮从私有 main 的 `3fa7949f210f06862e132ca53262ac5913f52028` 增量开发。下表区分已完成的代码、隔离运行结果和需要外部条件的结论。所有账号、主机、流量和通知地址都是本地实验数据。实际连接 Cloudflare、正式通知、宿主常驻服务和生产部署不在本轮操作范围。

## 30 项追踪

| 项 | 实现和本机证据 | 限制或另需验证 |
| --- | --- | --- |
| 0.1 | Rust 工作区、浏览器生产构建、workers-rs WASM、Compose 随独立卷启动并健康。详见下方构建命令 | 未做公网部署 |
| 0.2 | db_upgrade.py 在专用旧库运行 12→15→15 个迁移，旧身份、任务、链接与 444 字节原报告保持。另测新卷空库迁移。permissions.py 断言 hub_app 低权限，schema.py 对比 27 张表 192 列，restore.sh 逐表对比、恢复后重放 | 旧库异常 NULL 或多重在途发布须先核实，不推断历史。CI 文件已改，云端未触发 |
| 0.3 | worker_budget.mjs 与 worker_capacity.mjs 计实际本地 D1 和 DO 调用。capacity_frames.py 计算 30 天本地存储。[公式与保护](monitoring-budget.md) | 真实 D1、DO、Worker 账单、24 小时与其它应用负载需独立云端条件 |
| 0.4 | React 视图、hooks、类型和传输拆分。browser.mjs、edge.mjs、paths.py 覆盖登录、深链刷新、脚本、异常、安全头和路径 | 本机浏览器和 Wrangler，不代表 Cloudflare 线上配置 |
| 1.1 | commands.py、permissions.py、monitor_faults.mjs、browser-roles.mjs 覆盖菜单、跨组拒绝、会话退出、禁用、角色变更、16 并发重放、审计和回滚 | 授权撤回依赖 Worker 可达，离线时按票据寿命限制 |
| 1.2 | monitor_revocation.py 实测原票失效、新组重注册。rollout.py 重启复用独立身份，权限取本地上限与中心交集 | 仅进程级重启 |
| 1.3 | linux.py 两架构和 agent_flow.py 验证注册、概况、发现、诊断。upgrade_edges.py 到期，任务单测拒绝乱序重放 | 状态盘整体损坏须人工核对 |
| 1.4 | rollout.py 两台候选升级，首台故障恢复不动第二台。trial.py 用 60 秒轮询配置验证单、双连接。upgrade.sh 强退忽略 TERM 的候选。upgrade_edges.py 测 stalled、互斥、撤权和迟到确认 | 无可信回执时保留阻断。未安装常驻守护程序 |
| 2.1 | probes.mjs 断言系统 CPU、内存、网速、磁盘；双观察者切换 60/2/60 秒。资源趋势按需启用，离线闹钟检查会话 | GPU 无可读传感器时缺测。已增加 DRM 与 IOAccelerator 字段解析，具体硬件和传感器权限需实机验证 |
| 2.2 | probes.mjs 实发 HTTP、HTTPS、TCP、ICMP、证书有效期，检查线路、尝试次数、失败空值和服务状态改变。container_flow.py 使用真实引擎 | 线路名为实验标签。TLS 为工具握手耗时，非纯网络 RTT。运营商和现场硬件需实测 |
| 2.3 | monitor.mjs 验证三地失联、正常、失败、升级、恢复与单点中断。worker_resilience.mjs 断开 D1 后两渠道投递并补录。notices.py 验证别名、SMTP 与 Webhook 独立重试、Telegram 一次、静默。monitor_faults.mjs 验证写失败和重放 | 只用回环接收器。网络确认丢失仍需接收端去重 |
| 2.4 | worker_upgrade.mjs、archive_batch.py、archive_volume.py、history.py、worker_retention.mjs 验证窗口、时间游标、迟到重算、按日清理、月流量和覆盖。六小时以合成时间窗口回填 | 未等待六小时真实离线，未跨真实 UTC 整点观察配置切换。超保留期未归档数据无法补回 |
| 3.1 | files.py、file_recovery.py、recovery_edges.py、agent_boundaries.py、browser-files.mjs 验证路径、硬链接、目录、鉴权、分片、校验、冲突、断点恢复、浏览器取消和回读 | 已提交写入不可取消，回收依赖下一次有效轮询或过期 |
| 3.2 | discovery.rs 按引擎发现，失败服务和容器关联有单测。container_flow.py 实测 Docker 与 Compose，permissions.py 区分失联与消失 | Quadlet 更新、回滚和拒绝场景由命令夹具验证，真实 Podman 与原生管理器未操作。大清单显式标识部分结果 |
| 3.3 | agent_flow.py 验证真实绑定文件变化退管，permissions.py 验证解除接管和重新发现。执行前重验本地策略与修订 | 目录和运行时权限由本地管理员配置 |
| 4.1 | 摘要、架构、配置和平台预检，拒绝源码构建。artifacts.rs 单测回环下载 8 MiB 分 8 块、每块间隔 1.35 秒 | 已实现限定主机和一次跳转的可选 GitHub 资产下载。仅测 URL 策略，真实私有资产和鉴权未联调 |
| 4.2 | native.py、linux-native.py 实际临时二进制故障恢复。containers.py 驱动切换与精确回滚。container_flow.py 贯通 Hub、Agent、Docker 和 Compose 安装、更新、日志、再发现 | 临时原生管理器为受控替身。未操作宿主 launchd 或 systemd |
| 4.3 | release.py、recovery.py、recovery_edges.py 四种策略、失败后逆序恢复、blocked、重试、跳过、超时、撤销、核验与双人隔离确认。native.py 中途终止后没有重复切换 | 无证据时锁必须保留。隔离证据的真实性由操作人负责 |
| 4.4 | permissions.py 验证禁止自批、新版废止旧审批、策略变化、审批人撤权。release.py 验证例外拒绝及仅本次有效 | 恢复计划中数据兼容性仍需责任人审核 |
| 4.5 | roles_flow.py 和 permissions.py 覆盖限定范围登记、同事件重放及冲突、自动、手动、审批、角色分离 | 未连接外部流水线 |
| 5.1 | node_identity.mjs 验证节点和机器轮换、撤销、跨组及他人机器拒绝、空成员和 WS 失效。browser-roles.mjs 核对首次展示编号与密钥 | 升级前无归属机器仅管理员可管理 |
| 5.2 | subscribe_flow.py、clients.py、period.py 验证直接与组授权、换链、换节点身份、授权待同步至确认、定时到期 | 客户端已缓存的配置不能远程删除 |
| 5.3 | accounting.py、meter_boundary.py、period.py 验证双节点并发、稳定事件、迟到、无键、重置与跨期、快慢 20 秒、配额事件、按时间检索 | 无稳定事件号时保留报告供核对。源时间保留，配额按首次接收时刻扣减。node_spool.py 覆盖 6 次确认丢失和重启 |
| 6.1 | xboard.py 用固定客户端构建、Linux sing-box 及隔离 HTTP，REST 和 WS 下均实测单节点、机器、撤权、空授权、租期与重连。node_identity.mjs 单测成员清空 | 上游原版硬编码版本 URL，需使用适配构建 |
| 6.2 | 11 种格式有结构断言，meter_boundary.py 运行 mihomo 和 sing-box 内核校验，另测 IPv6、ETag、UA、分组及用量头 | 未宣称所有客户端实际导入通过 |
| 6.3 | 实际转发和独立内核检查见下文 | 需要隔离图形账号、指定版本客户端、可达测试服务与手动及自动刷新 |
| 6.4 | managed_node.py 在无外网 Linux ARM64 容器中，由真实 Hub、Agent 和同一个 Xboard-Node 完成安装、只拒绝转发的内核检查、订阅启用、失败升级及同摘要回滚，验证新回执 | 测试替换进程管理器。真实 systemd 或 launchd 仍需获准的专机 |
| 7.1 | macOS ARM64 与 Linux ARM64、x86_64 均实际运行 Agent。ARM64 Linux 复测原生、分片 | Linux x86_64 使用仿真。Intel Mac、真实重启、跨发行版和原生管理器需专机 |
| 7.2 | 单库恢复 27 张业务表计数与摘要相符，低权限应用重放计量仍为 30 字节。独立主控实际停机 605.02 秒，全程 29 次样本，回环 Webhook 两条，恢复并重复同步后站内仍为两个原始事件 ID | 24 小时云端稳定性与真实费用未验证 |
| 7.3 | README、api.md、layers.md、operations.md、node.md、测试脚本和受限 CI 流程已同步 | 发布前核对本地身份、凭据来源、备份和可用额度 |

## 复现与安全前提

1. 使用同一 Docker 本地 Unix socket、独立的 PostgreSQL 18 测试容器，名称以 hub-lab-layer- 开头，只绑定 127.0.0.1 的独立端口。在专用库启用 pg_stat_statements。先用 owner 执行 migrate 并应用 deploy/runtime.sql。只给服务传 hub_app 的 DATABASE_URL，移除 owner 和引导密钥。测试客户端单独持有实验 BOOTSTRAP_KEY。LAB_DB 填专用容器名，LAB_CONTEXT 默认 desktop-linux。数据库观测、迁移和实验造数才使用 owner。tests/isolated.py 核对本地 Docker 端口和受限角色 URL。
2. 先按 README 构建。执行 `cargo fmt --all --check`、`cargo clippy --locked --workspace --all-targets -- -D warnings`、`cargo test --locked --workspace` 和 `cargo build --locked --workspace`。共 34 项 Rust 单测通过。另执行 `cargo build -p monitor-worker --release --target wasm32-unknown-unknown --locked`、控制台 `npm ci && npm run build`、监控端 `npm ci --ignore-scripts`、`worker-build --release --no-opt` 与 Wrangler 本地 dry-run。Vite 对 Radix 客户端指令有非阻塞打包提醒。Compose 使用独立项目名、独立端口、随机实验凭据，运行 build、up --wait 和端到端测试后仅 stop，保留卷。
3. 启动 TEST_HUB 对应服务，默认本机 19818。CI 的常规序列及启动顺序见 .github/workflows/check.yml。用 `python3 tests/脚本名.py` 或 `node tests/脚本名.mjs` 执行上表每项。数据库查询数测试须独占，禁用 MONITOR_URL。recovery.py 使用 RELEASE_SECONDS=4。upgrade_edges.py 单独使用 TASK_SECONDS=2、UPGRADE_TIMEOUT=1、SYNC_SECONDS=1。其他发布测试恢复默认超时。restore.sh 在无并发写入时执行，脚本启动独立受限进程验证原库和恢复库。
4. 本地 Worker 专用入口为 `sh tests/worker-lab.sh .local/worker-test`，需要全新目录、已构建的 WASM、PATH 中的 Wrangler 和新生成的 64 位十六进制 CONTROL_KEY。固定回环 18787，通知仅往本机 19819。LAB_D1 设为该目录的 store 绝对路径，LAB_WRANGLER 设为本机可执行文件。受限测试主控开启 MONITOR_URL、CONFIG_SECONDS=1、SYNC_SECONDS=3、RECHECK_SECONDS=5。worker_retention.mjs 另需全新测试目录和 LAB_EDGE_DIR，先单独执行。outage.py 另以 LAB_WORKER_PORT=18793、独立存储和独立测试密钥启动 Worker，实际停止其自建主控 605 秒。slow_worker.py、outage.py 和 performance.py 只在独立容器里使用 LAB_OWNER_URL 创建隔离库，应用连接仍为 hub_app。
5. 测试 SMTP 仅编译 `cargo build -p hub-api --features lab` 后可用。测试进程设置 SMTP_TEST_PORT=19830、MAIL_SECONDS=1、SMTP_FROM、SMTP_TO 为 .invalid 地址及 `SMTP_ROUTES='{"oncall":"ops@lab.invalid"}'`，禁止设置真实邮件主机或密码。monitor.mjs、notices.py、outage.py 同用 19819，依次运行。浏览器脚本通过 PLAYWRIGHT 选择专用安装，CONSOLE_ORIGIN 指向本地 Vite。系统探测脚本使用本地 OpenSSL。Linux 测试须预置两种架构的 Agent、编译镜像 LAB_COMPILER，禁止外网。rollout.py 参数为单独准备的旧版受信 Agent。
6. 外部客户端核对使用 `MIHOMO` 和 `SINGBOX` 指向隔离调用的内核。固定上游构建与内部网络详见 [node.md](node.md)。真实 Cloudflare 验证需要专用低额度账号、预览域名和告警限额；运行 30 台至少 24 小时后核对 D1、Worker、DO 指标。真实通知须另获准使用沙箱收件人，验证 TLS、送达、限流及重复。桌面导入须用独立配置目录，核对刷新、换链、禁用与离线恢复。跨平台常驻升级需可回滚虚机和明确安装许可。

## 路由和边缘行为

运行 `TEST_CONSOLES=http://127.0.0.1:5173,http://127.0.0.1:18788 MONITOR_URL=http://127.0.0.1:18787 python3 tests/paths.py` 与 `node tests/edge.mjs`。枚举 Hub 91 个方法和路径组合、78 个路径形状，302 次负例均为 404。Worker 9 个外部路径共 27 个负例，Vite 与 Wrangler 控制台各 6 个正例和 18 个负例。测试不跟随重定向。扫描覆盖后端、迁移、客户端、Agent、Worker、部署脚本、Dockerfile、代理、示例、文档和工作流。

| 请求 | 实测 |
| --- | --- |
| GET /me、/hosts、/subscriptions，POST /api/server/report，GET /api/server/user | 合法身份 200，无有效管理身份 401 |
| GET /api/v1/server/UniProxy/user、/api/v1/server/config、/api/v1/server/ws、/api/v1/client/subscribe、/api/v2/client/subscribe | 旧路径负例 404 |
| POST /api/v1/server/UniProxy/push、/api/v1/server/report、/v2/agent/poll | 负例 404，无版本别名或重定向 |
| POST /sample，POST /v1/sample | 合法样本 200，负例 404；无 Bearer 401，声明或流式超过 64 KiB 为 413 |
| GET /、/index.html、/hosts、/releases/4、/subscriptions/12 | 200 text/html，no-store |
| GET 哈希 JS、CSS | 200 text/javascript、text/css，immutable |
| 缺失 JS、CSS、任意未知路径、/v1/hosts、/api/v1/client/subscribe | 404 text/plain，no-store |
| POST /hosts 到静态站、错误来源配置下 GET /hosts | 405 和 503 text/plain，no-store |

[Cloudflare 静态资源头规范](https://developers.cloudflare.com/workers/static-assets/headers/)支持 _headers。原始生产构建的静态响应已有 CSP、nosniff 和 Referrer-Policy，缺失脚本的浏览器导航请求错误地回退到 HTML，脚本错误响应也缺安全头。现在页面、静态资源和错误响应均带精确连接白名单、frame-ancestors 限制、DENY、nosniff 和 no-referrer。额外以无效 HUB_ORIGIN 进行 503 检查。外部产品自带 URL 只在其自身调用和构建输入中保留。

## 第二轮关键回归

| 命令 | 实测 |
| --- | --- |
| `python3 tests/recovery_edges.py <场景>` | 用 RELEASE_SECONDS=3、TASK_SECONDS=3、MAX_FILE_BYTES=262144、SYNC_SECONDS=1，逐项运行 changed、invalid、unknown、stale、transfers、timeout、denied_back、late。拒绝覆盖变更历史、无依据解锁、过时确认、绕过回滚和失效传输 |
| `python3 tests/file_recovery.py` | 512 KiB 文件超过 256 KiB 时任务失败，后续 summary 成功。另测实际 Agent 在写入与重启任务超时后的只读核实 |
| `cargo test -p hub-api other_peers_keep_admission` | 进程内 20000 个不同的合成请求头只占一个对端槽，另外两个来源可用。基线同一单测失败 |
| `node tests/worker_resilience.mjs <场景>` | 分别运行 alerts、rotate、disk。history 和旧 claim 异常、D1 整体异常、数据库与接收端确认丢失、补录、并发排空、代次隔离、会话过期、清理和写入分别失败均通过 |
| `node tests/worker_upgrade.mjs` | 独立本地 D1 重复应用 schema，历史指标保留，205 个历史事件按 200 加 5 分页，模拟读取中断后原游标重放一致，补入旧时刻事件仍能增量读取 |
| `python3 tests/monitor_transport.py` | 实际 Agent 对本地故障端连续提交失败，PG 经控制通道恰好记录一次中断和一次恢复。没有冒充真实 DO 平台超额 |
| `node tests/browser-rules.mjs` 与 `node tests/browser-files.mjs` | 无 hosts 权限的规则编辑者修改单项保留其他值，过时表单 409。420123 字节往返成功，取消确认和取消失败分别提示 |
| `python3 tests/db_upgrade.py <可信的上一版程序>` | 先用旧程序在新实验库迁移和写入，切换到新程序并重复迁移，以 hub_app 重放并核对原始对象和用量 |
| `python3 tests/lock_scope.py` | 合成节点有共享阻塞者时，旧版 3 项均等待，新版读取用户、配置和重复报告均完成，锁等待 0 |

对照命令为 `python3 tests/performance.py <基线原生调试版> <本轮原生调试版>`。同机 PostgreSQL 18 同容器两个新库，两份二进制均用同一 lab 特性调试构建，运行时不启用通知。两版各预热一次，五轮交替次序，每轮 2 节点、1 订阅、12 并发、200 个新事件及 200 个重放。检查两节点合计 10000 字节。含预热 4800 请求，零错误。

| 版本 | 耗时中位数 | 吞吐中位数 | 各轮 P50 中位数 | 各轮 P95 中位数 |
| --- | --- | --- | --- | --- |
| 本轮基线 | 0.367 秒 | 1089.1 请求/秒 | 13.28 毫秒 | 18.73 毫秒 |
| 本轮优化 | 0.260 秒 | 1537.9 请求/秒 | 5.35 毫秒 | 13.14 毫秒 |

以只读观测连接按 10 毫秒目标间隔采样 pg_stat_activity。基线 238 个活跃观测点共 2193 个活跃会话样本，其中锁等待 2069，节点语句 1962，入账语句 107。新版 164 个点、1290 个样本，锁等待 1175，节点语句 0，入账语句 1175。它们是观察次数，不能折算成逐请求等待时长。结果支持热点由节点转向必要的订阅串行化，不能断言所有变化只由一把锁造成。最终 Compose 发布镜像独立一次 400 请求样本耗时 0.19 秒，2104.7 请求/秒，P50 4.76、P95 12.28 毫秒，不能与调试版直接比较。

- [分层查询计数](layers.md)对照 1 与 30 个目标。slow_worker.py 的 16 个外呼持有 0 个空闲事务，2 个数据库连接仍能核验和撤权。最近两轮撤权和身份检查约 11.4、11.14 毫秒，16 项都返回 403。低阈值 50 个合成无效请求中 20 次 401、30 次 429，匿名审计新增 0，合法管理员仍可用。该管理员达到凭据阈值时，另一 Agent 的有效轮询返回 200。
- 浏览器生产包与 Wrangler 测试检查精确 CSP，TEST_EDGE_ERROR 指向带错误来源的独立本地静态服务。自动检查 503、同一来源合并及合成 304。用 `python3 tests/agent_boundaries.py`、`python3 tests/quadlet.py` 验证测试命令适配器。真实容器用 container_flow.py 和 containers.py。
- 本地 D1 1080 行生成 90 条小时汇总，迟到修正 10800 至 10810 字节。另有 54090 个窗口跨六个合成小时，末小时 54000 个，约 3.41 秒生成 990 条汇总共 216360 字节。合成 31 天为 74400 字节，45 天中缺 1 小时，覆盖率 0.998611、成功率 0.8。独立停机实测与历史合成测试分开记录。具体计费和限制见[监控预算](monitoring-budget.md)。
- 11 种输出为 Clash、ClashMeta、General、Loon、QuantumultX、Shadowrocket、Shadowsocks、SingBox、Stash、Surfboard、Surge。mihomo 1.19.35 验证 Clash、ClashMeta 和 Stash，sing-box 1.14.12 验证 SingBox。固定 [Xboard 源码](https://github.com/cedar2025/Xboard/blob/d826a3b32f73bde24acce2a3ab033c6538ce121d/app/Protocols/QuantumultX.php#L39) 使用 Base64，保留双模式。实际代理测试 WS 机器模式 6842 字节，REST 机器模式 7153 字节，单节点各 1555 字节。最后用户移除、空重放、再授权、离线租期、断线重连与移组均复测。受管端新启动检查另用更新适配构建和实际程序回滚验证。

## 范围说明

首版保留 `shared::PowerProvider`，不接入云厂商或带外设备。节点协议专注 Shadowsocks AES-128-GCM 与 11 种输出，未实现上游所有协议、设备统计和高级规则。Rust Worker 真实执行入口和告警规则；Durable Object、存储、网络和调度仍有 JS。图形客户端、远端 CI、真实外部收件、云端计量、长期运行、硬件和真实平台服务管理器未用本机模拟结果替代。
