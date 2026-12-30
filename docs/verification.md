# 增量验收记录

基线为私有 main 的无父提交 `ccdc09ccec5e41cd2b5c58647a77dd8419e209ac`。以下是 2026-12-30 的本机隔离验证。没有访问生产、修改宿主机常驻服务、改动个人客户端或发送真实外部通知。这里的“通过”只适用于相应测试。未完成的开发、已实现待复测、外部前提分列。

## 30 项追踪

| 项 | 本机实现与已通过证据 | 仍缺的实现或限制 | 已实现待测或外部条件 |
| --- | --- | --- | --- |
| 0.1 | Rust 工作区、Agent、Hub 镜像、Worker WASM、控制台分别构建。新 Compose 返回 ready 200 | 无已知本机构建阻塞 | 未做公网部署 |
| 0.2 | 空库迁移、迁移与运行角色分离、备份恢复和重复上报。工作流覆盖共享依赖 | 运行角色仍有跨业务表读写权 | 只运行本地检查，GitHub Actions 未触发 |
| 0.3 | 30 台加三地各 10 个目标，SQLite 滚动容量和真实节点测试，见下文 | 容量告警为估算 | 真实 D1 与 DO 账单需专用云账号 |
| 0.4 | 静态入口和 Vite 路由、浏览器登录、详情页刷新、旧路径拒绝 | 无已知本地路由缺口 | 未做 Cloudflare 在线发布和版本切换 |
| 1.1 | 角色、操作权限、可选菜单白名单、组查询与调组、会话、审计。16 个并发重试只生成一个任务 | 每台主机一个主组，角色可有多个授权组 | 外部身份源和 MFA 不属于本次验收 |
| 1.2 | 一次注册、重复拒绝、撤销、重启沿用身份和能力上限 | 监控撤销受同步间隔影响 | 未重启真实物理机 |
| 1.3 | 三种平台执行概况与发现，回执重领，过期与协议检查，变更组后排队任务拒绝 | 多次断电丢失整个本地状态目录仍需人工调查 | 真实长时间断网未测 |
| 1.4 | 两台测试进程、两版可执行文件。首台失败恢复，不更新后续主机。再逐台升级并核对双连接、身份、授权和接管 | 需预置本地批准的版本及摘要。超时批次标记停滞，不自动续跑 | 未通过宿主机常驻服务演练 |
| 2.1 | 双查看者共享采样，最后断开后降频。CPU、内存、磁盘、I/O、网速、进程、连接数和 GPU 可用性 | GPU 仅已接入可读 NVIDIA 数据。实时提频需等下一次上报 | 缺实体 GPU 和持续看板负载 |
| 2.2 | 实机 Agent 回环 HTTP、502、HTTPS、TCP、ICMP、短期证书与阈值。采集线路尝试次数、丢包、服务状态和按运行时可得的资源值 | 不自动探测公网运营商地址。服务指标需本机显式启用，缺传感器时部分字段不可得 | 运营商三网和多地域实体线路、Podman 与原生管理器实机资源值待测 |
| 2.3 | 独立事件、静默、区域升级、恢复、离线、按渠道持久重试、站内通知和收件人别名。见 notices.py | 接收地址由本机运维配置，未开放任意地址录入。超时后对端已收仍需接收端幂等 | 真实 Telegram、SMTP、外部 HTTPS Webhook 均未发送 |
| 2.4 | 可改窗口与保留期、分页归档、加权重算、月流量与覆盖率。744 小时及 1080 小时测试通过 | 近期单次下钻有 32 天及 50000 行上限。缺测按窗口覆盖，不推测未上报字节 | 没有 24 小时云端实测；6 小时为注入历史样本 |
| 3.1 | 双平台临时文件。128 KiB 分片、并发重传、乱序、续传、版本冲突、篡改、链接、取消、撤权、二进制浏览器往返 | 目录浏览为白名单相对路径清单。最多 32 MiB，在线编辑 256 KiB。下载通过浏览器流逐片拉取后合并 Blob，未提供单请求长连接下载 | 真实用户文件与日志未读取 |
| 3.2 | 按运行时发现、Compose 标签、Podman 单元关联、驱动状态和本地配置指纹。稳定标识单元测试通过 | 无法可靠关联缺标签的任意共享资源，部分引擎错误只显示通用原因 | Mac VM 启动顺序、Podman、Quadlet、systemd 与 launchd 真实发现待测 |
| 3.3 | 只读默认、指纹预览、接管修订、按服务授权、解除不停止。Compose 只更新选定服务 | 未登记的共享文件需操作人员纳入 bindingFiles | 真实共享生产实例未接管 |
| 4.1 | 制品摘要、系统和架构、配置修订、策略快照、驱动二次预检。错误架构和源码 Compose 拒绝 | 只允许可信固定地址或本地制品，通用 GitHub Release 重定向和私有仓库鉴权需预先准备 | 真实外部制品下载未测 |
| 4.2 | Mac 和 Linux ARM64 真实临时程序、HTTP 503、程序与配置恢复，新装失败仅撤销本次资源。独立 Docker、Compose 真实切换验证 | 驱动要求专属服务目录、预审参数和原生单元。没有自动生成任意生产单元 | 未在宿主机注册原生服务，未在 Podman 下实测 |
| 4.3 | 逐目标串行、四策略和暂停处理。切换后终止 Agent，再按原任务核对实际版本与健康，没有重复启动 | 无法核实的状态停在 unknown，需人工对照现场，不会推测失败并重做 | 跨地域多机网络故障待测 |
| 4.4 | 禁止自批、恢复方案门禁、常规和例外分别审批、拒绝零变更、策略漂移失效 | 数据迁移兼容性依赖负责人和本地驱动结论，程序回滚不覆盖数据库或卷 | 真实数据库破坏性变更不执行 |
| 4.5 | 流水线按服务与环境限定，登记、自动、手动和审批、查询结果、同事件重放通过 | 结果采用调用端查询，未提供外部主动回调 | 未接入线上 CI |
| 5.1 | 手动或受管、机器身份、分组、路由和状态。节点角色无权部署或读取未授权主机组关联 | 节点协议为 Shadowsocks AES-128-GCM，路由使用 JSON。其他协议未适配 | 真实公网管理未验证 |
| 5.2 | 无业务账号创建、组去重、到期和暂停、换链与独立节点凭据轮换，节点应用回报与待同步状态 | 离线期间有授权租期，不能保证瞬时生效。节点声明不能替代实际客户端探测 | 实测为自有客户端和自有数据 |
| 5.3 | 双节点聚合、相同增量、乱序、迟到、手动边界、重放冲突、配额告警去重、实流量 | 无稳定事件号的报告只能标记待核对。节点彻底丢失本地计数或全程丢失响应后的重新合并有计量风险 | 长周期自动跨月实流量未测 |
| 6.1 | 固定 v1.13 源码和专用构建适配，单节点、机器模式、REST、WS 和真实请求授权至撤权，断线租期与恢复测试通过 | 未改造原版二进制不能直连本项目路径。未实现全套上游设备统计 | 生产节点不参与验证 |
| 6.2 | 11 种输出逐项断言、两个内核加载、UA 选择、更新、失效以及凭据分离 | 仅通用 Shadowsocks 子集，不包含全部上游高级模板和所有客户端版本协商 | 未在 11 个图形客户端逐一验收 |
| 6.3 | 已用独立 mihomo 和 sing-box 检查，Linux sing-box 完成实际代理请求 | 不操作既有桌面用户配置 | Clash Verge Rev 与 sing-box for Apple 的图形导入、手动和自动刷新均待隔离用户环境 |
| 6.4 | 专用节点预览与发布入口、审批复用、影响范围、健康与通信双门禁。受管程序故障后旧版恢复 | 需要预先批准的驱动、资产、节点身份。尚未把上游真实节点自动安装与回滚合并成一次完整实机演练 | native.py 用真实本地程序和测试通信，xboard.py 单独验证真实节点，不混同两项 |
| 7.1 | Linux ARM64、模拟 x86_64、macOS ARM64 各运行 Agent；前两类原生程序测试见下文 | 发行版特有运行时需相应驱动 | 没有 Intel Mac、独立 Linux 物理机及所有发行版 |
| 7.2 | 隔离库备份、恢复、重复上报、30 台容量、独立通知、节点与 Agent 断线、发布恢复 | 失去 D1 和自托管两端保留范围外的数据无法补齐 | 605 秒停机属于基线已有证据，本轮独立测试没有冒充云端演练 |
| 7.3 | 配置、安装、守护、备份、接口、节点构建和测试脚本已随源码交付 | 不在 Git 中存放可执行安装包、凭据或生产环境绑定 | 无生产发布，真实回退需独立预览环境 |

## 可复核的环境和命令

- macOS 27.3 ARM64，Rust 1.100.0，Go 1.27.5，Node.js 26.15.1，Docker Desktop 29.10.1，PostgreSQL 18.7，Wrangler 4.177.0 本地运行时。
- `cargo fmt --all --check`、`cargo clippy --locked --workspace --all-targets -- -D warnings`、`cargo build --workspace --locked`、`cargo test --workspace --locked` 均通过。7 个单元测试覆盖能力、文件、稳定标识、策略、历史、告警、分桶。另执行 `cargo build -p monitor-worker --locked --release --target wasm32-unknown-unknown`、隔离副本 `npm ci --ignore-scripts --no-audit --no-fund && npm run build` 和 `ruff check tests deploy/build-node.py`。Vite 依赖中的 use client 指令有两条非阻塞构建提示。
- `docker build -f deploy/Dockerfile -t server-hub-lab:review .`，按 README 的 Compose 步骤，将 HUB_IMAGE 设为测试标签，执行 config --quiet、up -d --no-build。空数据卷完成九个迁移，迁移和授权容器正常结束，GET /ready 返回 200。另对原有隔离库逐版迁移测试。
- 回环 Hub 默认 127.0.0.1:19818，TEST_HUB 可设为其他回环地址。仅使用专用测试 BOOTSTRAP_KEY。依次执行 `python3 tests/e2e.py`、`python3 tests/release.py`、`python3 tests/commands.py`、`python3 tests/accounting.py`、`python3 tests/clients.py`、`python3 tests/files.py`、`python3 tests/native.py`。最后两项使用私有目录，前者传送 700011 字节分为六片，四个同片请求仅产生一个任务，后者使用 cc 编译三个回环服务程序，不调用系统服务管理器。
- `python3 tests/containers.py` 需要本地 Docker Desktop、Python slim bookworm ARM64 镜像，阻止联网构建，用两份不同摘要的本地镜像、只读根与无网络容器验证 Docker 和 Compose，恢复原容器 ID，未启动 Compose 中的数据库依赖。测试只删除驱动本次新建且必须回退的失败实例。
- `cargo zigbuild --locked -p agent --target aarch64-unknown-linux-gnu.2.28 --target x86_64-unknown-linux-gnu.2.28`（cargo-zigbuild 0.25.1、Zig 0.14.1），`python3 tests/linux.py` 通过两种 Linux 架构的注册、概况与发现。使用含 cc、Python 3、Bash 的本地 ARM64 编译镜像设置 LAB_COMPILER，执行 `python3 tests/linux-native.py`。它在 --network none 的 Linux 容器内复用原生及文件测试，控制面经字节管道与本地 Hub 通信。macOS 直接执行同套测试。
- `sh tests/upgrade.sh` 为守护失败单测。另使用本轮开发中两个不同版本的真实本机编译物，`python3 tests/rollout.py "$OLD_AGENT"` 模拟坏候选和 0.1.0 到 0.2.0 的升级。旧构建已包含本次试运行握手，不等同于首版 Git 二进制。可在隔离源码副本把 agent 版本改成较小值、编译保存，正式副本构建新版本。需要本地 MONITOR_URL 和已同步的 Worker。旧版首次接入新升级协议应先用安装包更新一次。
- `node tests/browser.mjs` 和 `node tests/browser-files.mjs` 需要回环 Vite、独立 Chrome 进程，PLAYWRIGHT 指向隔离安装的模块目录。覆盖登录、详情刷新、390 像素视口、受限菜单和 420123 字节文件逐字节下载核对。
- `node tests/probes.mjs` 使用 OPENSSL 指向 OpenSSL 3，生成两天有效的临时本地证书，明确测试 CA，正常阈值通过，七天临期告警，HTTP 502 被计为失败，ICMP 两次回环无丢包。撤掉探测能力后仅有主机指标。
- `node tests/monitor.mjs`、`python3 tests/notices.py` 顺序执行。MONITOR_URL 指向回环 Wrangler；测试 WEBHOOK 为 http://127.0.0.1:19819/alert，TEST_TELEGRAM_ORIGIN 为 http://127.0.0.1:19819，SMTP_TEST_PORT 为 19830，SMTP_FROM、SMTP_TO 使用 lab.invalid 地址，SYNC_SECONDS=4。每个测试事件模拟 SMTP 451 后 250、Webhook 503 后 200，已成功的 Telegram API 模拟接收一次。两条静默、两条送达，站内四条去重。测得双浏览者共享采样、真实定时器离线恢复和撤销后的 401。
- `LAB_DB=hub-lab-专用测试容器名 python3 tests/history.py` 使用本机临时库生成 2026 年 10 月 744 个整点、共 74400 字节，45 天 1080 小时，缺测 1 小时另有 1 个半覆盖小时，覆盖率 99.8611%，实际观测成功率 80%。这是人工注入数据的查询验证。相同 LAB_DB 执行 `sh tests/restore.sh` 后，隔离恢复库的 24 张表行数和内容摘要一致，含 31 台测试主机、189 项任务、29 次发布、21 份订阅、44 个传输、100 条分片步骤、4 个升级批次、2170 条小时记录。重放同一报告返回 duplicate=true，该订阅历史总量保持 10050 字节。

## 无版本路径检查

`TEST_CONSOLES=http://127.0.0.1:5173,http://127.0.0.1:18788 python3 tests/paths.py` 同时带上本地 MONITOR_URL。脚本检查 Hub、节点、Agent、控制台、边缘入口、Worker、部署文件和文档，按注册方法发请求，禁用自动跟随重定向。83 个 Hub 方法路径组合、71 种形状，261 个负例全部为 404；Worker 八条路径共 24 个负例；Vite 与本地静态入口各六个正例、18 个负例。

| 请求 | 结果 |
| --- | --- |
| GET /me、/hosts、/releases、/subscriptions、/nodes、/traffic、/notifications、/upgrades、/quota-events、/roles | 合法凭据 200，无凭据 401 |
| POST /agent/register、/transfers、/upgrades，PUT /transfers/{transfer}/parts/{part} | 授权测试为 200。已用注册凭据为 401，错误分片摘要 400，重传异内容 409，超过并发上限 429 |
| GET /v1/me、GET /v2/hosts、POST /api/v1/transfers、GET /api/v2/server/config、POST /api/v2/server/report | 404 |
| Worker POST /sample、POST /v1/sample、POST /api/v2/history | 正常样本 200，后两项 404 |
| 控制台 GET /releases/1、/subscriptions/1、/v1/hosts、/api/v1/me | 前两项 200，后两项 404 |

[外部节点适配和实验步骤](node.md)中原版上游定义由其自己的客户端保留。本项目不提供带版本的接入端、反向代理或跳转。专用节点构建在客户端面板适配层生成无版本请求，测试隧道只传 TCP 字节。

## 客户端与计量

上游对照为 [Xboard 固定提交的格式入口](https://github.com/cedar2025/Xboard/tree/d826a3b32f73bde24acce2a3ab033c6538ce121d/app/Protocols)、ClientController 与 ServerRoute，节点基准为 [Xboard-Node v1.13 的面板客户端](https://github.com/cedar2025/Xboard-Node/tree/0a29338e1f102a462363ce3527417029f89bab28/internal/panel)。只保留功能映射和自有生成样本。e2e.py 以两个本地节点逐项断言，clients.py 检查识别、刷新、旧链接拒绝及节点认证独立轮换。

| 格式 | 实际验证层级 |
| --- | --- |
| Clash | 两条代理，mihomo 配置检查通过 |
| ClashMeta | 两条代理，mihomo 配置检查通过 |
| General | Base64 解码为两条 SS URI |
| Loon | 两条 Shadowsocks 配置行 |
| QuantumultX | Base64 解码后两条协议行 |
| Shadowrocket | 解码为两条 SS URI |
| Shadowsocks | SIP008 servers 两条及流量字段 |
| SingBox | 两条出站，内核检查及真实受限网络转发 |
| Stash | 两条代理的结构断言 |
| Surfboard | Proxy 段和两条加密参数行 |
| Surge | Proxy 段和两条加密参数行 |

内核检查使用 `mihomo -d "$LAB" -t -f "$LAB/ClashMeta"`、相同命令检查 Clash，以及 `sing-box check -c "$LAB/SingBox"`。mihomo Meta 1.19.35 来自本机 Clash Verge 2.6.0 附带的内核；sing-box 1.14.12 使用 macOS 校验与 Linux ARM64 实际客户端。没有打开或改写个人桌面配置。REST 与 WS 两轮真实测试均通过，一次 REST 运行记录机器模式 7153 字节、单节点 1555 字节。最终 WS 复跑记录 5287 和 1555 字节。按测试时段内实际收到的上报计量，轮询时点不同，不把上述值当作每轮定值。逐项执行可转发、最后用户移除后不可转发、重放空授权、重新授权；机器模式还实际断开控制面，租期超时后拒绝，重连空状态仍拒绝，重新授权恢复，移出组再次拒绝。测试目标固定在无外网 Docker 内部网络，不改变上游私网访问拒绝规则。

## 性能与故障记录

- 最新 Compose release 镜像与新隔离数据库，12 个 Python 线程通过本地 HTTP 每请求建立连接，两节点上报同一订阅 200 个独立事件、各重复一次。每笔上行 10、下行 40 字节。400 次共 0.244 秒，1642.0 次/秒，P50 7.93 毫秒，P95 13.03 毫秒。核对 10000 字节，重传无重复累计。原生 debug 主控一次并发实测 0.483 秒，828.6 次/秒，P50 8.84 毫秒、P95 47.63 毫秒。结果受主机并行测试负载影响。新增同订阅串行计量和配额事件后，此轮吞吐低于基线短测，未作长期容量保证。
- 本地 Wrangler 的 30 个并发请求，每台一个主机样本，其中三台另各带十个探测目标，共 73 毫秒。采样间隔返回 60、2、60 秒。测试含重复序号 409、错误凭据 401、单地到多地及两次恢复。未使用云服务。
- `python3 tests/capacity.py` 在内存 SQLite 按 D1 模式加速写入 30 天等量的 518400 行耗时 1.588 秒，表 88698880 字节、唯一索引 15478784 字节。滚动新增与删除合计 34560 行耗时 0.074 秒，计入一个索引约 69120 次写操作。未计全量服务、告警、其他应用和网络费用。
- 首版曾停止原生主控 605 秒并收到独立本地告警，向 D1 注入 72 个五分钟窗口后补成六条小时汇总，重复同步仍为 720 字节。本轮另测原始事件去重及真实断连。两次实验都没有证明公网 SLA。
- 初测遇到机器空授权丢失、长断连后刷新不及时、Docker 架构检查在系统 Bash 下未中断、早期回环目标被节点内建防护拒绝。分别修正客户端空集合与租期、连接中断及过期刷新、显式退出检查，改用专有内部网络测试服务并保留原防护。上述场景已复测。

## 外部验证闸口

1. 专用 Cloudflare 预览账号、独立 D1 和 DO、配额与费用批准后，在无生产流量的环境发布候选版本，重复导航、独立回退和 30 主机、三地各十目标连续 24 小时测试，记录脚本请求、DO 时长和连接、D1 读写、存储与清理。没有该数据不能判断免费额度是否足够。
2. 使用全新 macOS 测试用户或专用 Apple 设备和获准的两个客户端，在无真实系统代理的隔离环境导入同一条合成订阅，改节点、手动刷新、等待自动周期、换链和停用，记录版本与时刻。缺这一步不能把内核通过等同图形导入成功。
3. 在一次性 Linux 和 macOS 虚机分别授权独立 systemd、launchd、Podman、Quadlet、Compose 测试实例，按驱动手册复测重启、运行用户、引擎晚启动、异常退出和恢复，再做一次包含真实节点程序的完整受控发布与回滚。当前证据不覆盖这些服务管理器和硬件差异。
4. 外部通知需独立测试租户、明确收件人和发送授权。先逐渠道发单条可识别测试事件，再模拟限流、短暂失败和恢复，按事件号核对，避免真实告警风暴。本次仅使用本机接收器。
