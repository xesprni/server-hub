# Server Hub 复验记录

本轮从私有 main 的 `b5a9ba1a200f072ccbddab2a3a34b6bd7a8e8129` 增量开发。下表区分已完成的代码、隔离运行结果和需要外部条件的结论。所有账号、主机、流量和通知地址都是本地实验数据。实际连接 Cloudflare、正式通知、宿主常驻服务和生产部署不在本轮操作范围。

## 30 项追踪

| 项 | 实现和本机证据 | 限制或另需验证 |
| --- | --- | --- |
| 0.1 | Rust 工作区、浏览器生产构建、workers-rs WASM、Compose 随独立卷启动并健康。详见下方构建命令 | 未做公网部署 |
| 0.2 | 旧库追加 0010 至 0012，新卷空库迁移。permissions.py 断言 hub_app 低权限，schema.py 对比 27 张表 187 列，restore.sh 逐表对比、恢复后重放 | 旧库异常 NULL 或多重在途发布须先核实，不推断历史。CI 文件已改，云端未触发 |
| 0.3 | capacity.py 计算 30 台及 3 地各 10 目标的本地 SQLite 占用。monitor.mjs 经本地 Wrangler 实发。估算包含两个索引、服务来源及可选预留 | 预计滚动写量超示例预算。实际云端费用、限额与并存应用要单测 |
| 0.4 | React 视图、hooks、类型和传输拆分。browser.mjs、edge.mjs、paths.py 覆盖登录、深链刷新、脚本、异常、安全头和路径 | 本机浏览器和 Wrangler，不代表 Cloudflare 线上配置 |
| 1.1 | commands.py、permissions.py、monitor_faults.mjs、browser-roles.mjs 覆盖菜单、跨组拒绝、会话退出、禁用、角色变更、16 并发重放、审计和回滚 | 授权撤回依赖 Worker 可达，离线时按票据寿命限制 |
| 1.2 | monitor_revocation.py 实测原票失效、新组重注册。rollout.py 重启复用独立身份，权限取本地上限与中心交集 | 仅进程级重启 |
| 1.3 | linux.py 两架构和 agent_flow.py 验证注册、概况、发现、诊断。upgrade_edges.py 到期，任务单测拒绝乱序重放 | 状态盘整体损坏须人工核对 |
| 1.4 | rollout.py 两台候选升级，首台故障恢复不动第二台。trial.py 用 60 秒轮询配置验证单、双连接。upgrade.sh 强退忽略 TERM 的候选。upgrade_edges.py 测 stalled、互斥、撤权和迟到确认 | 无可信回执时保留阻断。未安装常驻守护程序 |
| 2.1 | probes.mjs 断言系统 CPU、内存、网速、磁盘；双观察者切换 60/2/60 秒。资源趋势按需启用，离线闹钟检查会话 | GPU 无可读传感器时缺测。当前 GPU 适配为 NVIDIA，其他设备尚未适配 |
| 2.2 | probes.mjs 实发 HTTP、HTTPS、TCP、ICMP、证书有效期，检查线路、尝试次数、失败空值和服务状态改变。container_flow.py 使用真实引擎 | 线路名为实验标签。TLS 为工具握手耗时，非纯网络 RTT。运营商和现场硬件需实测 |
| 2.3 | monitor.mjs 验证三地失联、正常、失败、升级、恢复与单点中断。notices.py 验证别名、SMTP 与 Webhook 独立重试、Telegram 一次、静默。monitor_faults.mjs 验证写失败和重放 | 只用回环接收器。网络确认丢失仍需接收端去重 |
| 2.4 | archive_batch.py、archive_volume.py、history.py、worker_retention.mjs 验证窗口、时间游标、迟到重算、按日清理、月流量和覆盖。六小时以合成时间窗口回填 | 未等待六小时真实离线，未跨真实 UTC 整点观察配置切换。超保留期未归档数据无法补回 |
| 3.1 | files.py、permissions.py、browser-files.mjs 验证路径、硬链接、目录、鉴权、分片、校验、冲突、断点恢复、浏览器取消和回读 | 已提交写入不可取消，回收依赖下一次有效轮询或过期 |
| 3.2 | discovery.rs 按引擎发现，失败服务和容器关联有单测。container_flow.py 实测 Docker 与 Compose，permissions.py 区分失联与消失 | 未实测 Podman、Quadlet 及系统级原生管理器。大清单显式标识部分结果 |
| 3.3 | agent_flow.py 验证真实绑定文件变化退管，permissions.py 验证解除接管和重新发现。执行前重验本地策略与修订 | 目录和运行时权限由本地管理员配置 |
| 4.1 | 摘要、架构、配置和平台预检，拒绝源码构建。artifacts.rs 单测回环下载 8 MiB 分 8 块、每块间隔 1.35 秒 | 未下载真实私有 Release 资产，重定向或私有鉴权源需预置 |
| 4.2 | native.py、linux-native.py 实际临时二进制故障恢复。containers.py 驱动切换与精确回滚。container_flow.py 贯通 Hub、Agent、Docker 和 Compose 安装、更新、日志、再发现 | 临时原生管理器为受控替身。未操作宿主 launchd 或 systemd |
| 4.3 | release.py、recovery.py 四种策略、失败后逆序恢复、blocked、重试、跳过、超时、撤销、核验与双人隔离确认。native.py 中途终止后没有重复切换 | 无证据时锁必须保留。隔离证据的真实性由操作人负责 |
| 4.4 | permissions.py 验证禁止自批、新版废止旧审批、策略变化、审批人撤权。release.py 验证例外拒绝及仅本次有效 | 恢复计划中数据兼容性仍需责任人审核 |
| 4.5 | roles_flow.py 和 permissions.py 覆盖限定范围登记、同事件重放及冲突、自动、手动、审批、角色分离 | 未连接外部流水线 |
| 5.1 | node_identity.mjs 验证节点和机器轮换、撤销、跨组及他人机器拒绝、空成员和 WS 失效。browser-roles.mjs 核对首次展示编号与密钥 | 升级前无归属机器仅管理员可管理 |
| 5.2 | subscribe_flow.py、clients.py、period.py 验证直接与组授权、换链、换节点身份、授权待同步至确认、定时到期 | 客户端已缓存的配置不能远程删除 |
| 5.3 | accounting.py、meter_boundary.py、period.py 验证双节点并发、稳定事件、迟到、无键、重置与跨期、快慢 20 秒、配额事件、按时间检索 | 无稳定事件号时保留报告供核对。超过偏差窗口的历史数据按原时间入账 |
| 6.1 | xboard.py 用固定客户端构建、Linux sing-box 及隔离 HTTP，REST 和 WS 下均实测单节点、机器、撤权、空授权、租期与重连。node_identity.mjs 单测成员清空 | 上游原版硬编码版本 URL，需使用适配构建 |
| 6.2 | 11 种格式有结构断言，meter_boundary.py 运行 mihomo 和 sing-box 内核校验，另测 IPv6、ETag、UA、分组及用量头 | 未宣称所有客户端实际导入通过 |
| 6.3 | 实际转发和独立内核检查见下文 | 需要隔离图形账号、指定版本客户端、可达测试服务与手动及自动刷新 |
| 6.4 | native.py 覆盖节点发布、健康、通信、订阅门禁和失败恢复。真实 Xboard 节点转发另测 | 两条链路尚未以同一真实 Xboard 二进制跑完自动安装和回滚 |
| 7.1 | macOS ARM64 与 Linux ARM64、x86_64 均实际运行 Agent。ARM64 Linux 复测原生、分片 | Linux x86_64 使用仿真。Intel Mac、真实重启、跨发行版和原生管理器需专机 |
| 7.2 | 单库恢复 27 张业务表计数与摘要相符，低权限应用重放计量仍为 30 字节。独立主控实际停机 605.03 秒，全程 29 次样本，回环 Webhook 两条，恢复并重复同步后站内仍为两个原始事件 ID | 24 小时云端稳定性与真实费用未验证 |
| 7.3 | README、api.md、layers.md、operations.md、node.md、测试脚本和受限 CI 流程已同步 | 发布前核对本地身份、凭据来源、备份和可用额度 |

## 复现与安全前提

1. 使用同一 Docker 本地 Unix socket、独立的 PostgreSQL 18 测试容器，名称以 hub-lab-layer- 开头，只绑定 127.0.0.1 的独立端口。在专用库启用 pg_stat_statements。先用 owner 执行 migrate 并应用 deploy/runtime.sql。只给服务传 hub_app 的 DATABASE_URL，移除 owner 和引导密钥。测试客户端单独持有实验 BOOTSTRAP_KEY。LAB_DB 填专用容器名，LAB_CONTEXT 默认 desktop-linux。数据库观测、迁移和实验造数才使用 owner。tests/isolated.py 核对本地 Docker 端口和受限角色 URL。
2. 先按 README 构建。执行 `cargo fmt --all --check`、`cargo clippy --locked --workspace --all-targets -- -D warnings`、`cargo test --locked --workspace` 和 `cargo build --locked --workspace`。共 25 项 Rust 单测通过。另执行 `cargo build -p monitor-worker --release --target wasm32-unknown-unknown --locked`、控制台 `npm ci && npm run build`、监控端 `npm ci --ignore-scripts`、`worker-build --release --no-opt` 与 Wrangler 本地 dry-run。Vite 对 Radix 客户端指令有非阻塞打包提醒。Compose 使用独立项目名、独立端口、随机实验凭据，运行 build、up --wait 和端到端测试后仅 stop，保留卷。
3. 启动 TEST_HUB 对应服务，默认本机 19818。CI 的常规序列及启动顺序见 .github/workflows/check.yml。用 `python3 tests/脚本名.py` 或 `node tests/脚本名.mjs` 执行上表每项。数据库查询数测试须独占，禁用 MONITOR_URL。recovery.py 使用 RELEASE_SECONDS=4。upgrade_edges.py 单独使用 TASK_SECONDS=2、UPGRADE_TIMEOUT=1、SYNC_SECONDS=1。其他发布测试恢复默认超时。restore.sh 在无并发写入时执行，脚本启动独立受限进程验证原库和恢复库。
4. 本地 Worker 专用入口为 `sh tests/worker-lab.sh .local/worker-test`，需要全新目录、已构建的 WASM、PATH 中的 Wrangler 和新生成的 64 位十六进制 CONTROL_KEY。固定回环 18787，通知仅往本机 19819。LAB_D1 设为该目录的 store 绝对路径，LAB_WRANGLER 设为本机可执行文件。受限测试主控开启 MONITOR_URL、CONFIG_SECONDS=1、SYNC_SECONDS=3、RECHECK_SECONDS=5。worker_retention.mjs 另需全新测试目录和 LAB_EDGE_DIR，先单独执行。outage.py 另以 LAB_WORKER_PORT=18793、独立存储和独立测试密钥启动 Worker，实际停止其自建主控 605 秒。slow_worker.py、outage.py 和 performance.py 只在独立容器里使用 LAB_OWNER_URL 创建隔离库，应用连接仍为 hub_app。
5. 测试 SMTP 仅编译 `cargo build -p hub-api --features lab` 后可用。测试进程设置 SMTP_TEST_PORT=19830、MAIL_SECONDS=1、SMTP_FROM、SMTP_TO 为 .invalid 地址及 `SMTP_ROUTES='{"oncall":"ops@lab.invalid"}'`，禁止设置真实邮件主机或密码。monitor.mjs、notices.py、outage.py 同用 19819，依次运行。浏览器脚本通过 PLAYWRIGHT 选择专用安装，CONSOLE_ORIGIN 指向本地 Vite。系统探测脚本使用本地 OpenSSL。Linux 测试须预置两种架构的 Agent、编译镜像 LAB_COMPILER，禁止外网。rollout.py 参数为单独准备的旧版受信 Agent。
6. 外部客户端核对使用 `MIHOMO` 和 `SINGBOX` 指向隔离调用的内核。固定上游构建与内部网络详见 [node.md](node.md)。真实 Cloudflare 验证需要专用低额度账号、预览域名和告警限额；运行 30 台至少 24 小时后核对 D1、Worker、DO 指标。真实通知须另获准使用沙箱收件人，验证 TLS、送达、限流及重复。桌面导入须用独立配置目录，核对刷新、换链、禁用与离线恢复。跨平台常驻升级需可回滚虚机和明确安装许可。

## 路由和边缘行为

运行 `TEST_CONSOLES=http://127.0.0.1:5173,http://127.0.0.1:18788 MONITOR_URL=http://127.0.0.1:18787 python3 tests/paths.py` 与 `node tests/edge.mjs`。枚举 Hub 89 个方法和路径组合、76 个路径形状，296 次负例均为 404。Worker 9 个外部路径共 27 个负例，Vite 与 Wrangler 控制台各 6 个正例和 18 个负例。测试不跟随重定向。扫描覆盖后端、迁移、客户端、Agent、Worker、部署脚本、Dockerfile、代理、示例、文档和工作流。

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

## 计量、归档和性能

- `python3 tests/performance.py <基线原生调试版> <本轮原生调试版>`。同机 PostgreSQL 18 同容器两个新库，每版一轮预热加五轮交替，每轮两节点、12 并发、200 个稳定事件各传两次，校验总流量 10000 字节。首次串行化改动从 1161.7 降至 673.7 请求/秒。合并锁定与去重后，复测基线 1154.8 与当前 1084.7 请求/秒，耗时中位数 0.346 与 0.369 秒，P50 为 6.81 与 13.43 毫秒，P95 为 17.36 与 17.87 毫秒。保留一致性代价，仍有优化空间。
- `python3 tests/slow_worker.py` 显式保持 16 个外呼等待，DB_POOL=2，空闲事务为 0，身份查询加策略修改 11.61 毫秒，16 项均重新鉴权返回 403。低限流实验 50 次无效凭据中 401 有 8 次、429 有 42 次，匿名审计写入 0。查询数见 [layers.md](layers.md)。最终 Compose 发布镜像同一 400 请求样本耗时 0.229 秒，1747.7 请求/秒，P50 5.5 毫秒，P95 15.8 毫秒。不能与调试版直接比较。
- 本地 D1 的 1080 行生成 90 个小时汇总，迟到修正使字节 10800 变为 10810。另有 54090 个窗口跨六小时，末小时 54000 个，约 3.47 秒生成 990 条汇总共 216360 字节。合成 31 天为 74400 字节，45 天 1080 小时中缺 1 小时，覆盖率 0.998611、成功率 0.8。独立实际闹钟删除过期指标、事件和投递记录，拒绝旧设置修订。
- 30 台并发加 3 地各 10 目标，本地 Wrangler 两轮耗时 91 和 74 毫秒。30 天内存 SQLite 实验生成 518400 行约 1.74 秒，表与两个索引合计 120123392 字节。按 60 条序列、每日 288 个窗口、每次写与删各算一行加两个索引，预测滚动 103680 行写入/天，已超过示例 100000 预算。调整窗口或减少额外序列后再实测，服务、事件、其他应用另计。参考 [D1 指标](https://developers.cloudflare.com/d1/observability/metrics-analytics/) 与 [平台限额](https://developers.cloudflare.com/d1/platform/limits/)。
- 11 种输出为 Clash、ClashMeta、General、Loon、QuantumultX、Shadowrocket、Shadowsocks、SingBox、Stash、Surfboard、Surge。mihomo 1.19.35 检查 Clash、ClashMeta 和 Stash 配置，sing-box 1.14.12 检查 SingBox。以 [Xboard 固定源码](https://github.com/cedar2025/Xboard/blob/d826a3b32f73bde24acce2a3ab033c6538ce121d/app/Protocols/QuantumultX.php) 对照 Base64，另提供纯文本。REST 和 WS 测试各观察到机器模式 4665 字节、单节点 1555 字节，均经过实际代理转发。没有将格式断言当作图形客户端实测。
