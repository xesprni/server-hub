# 逐项验收与限制

2026-12-30，本机 macOS 27.3 Apple Silicon，Rust 1.100.0，Node.js 26.15.1，Docker Desktop 引擎 29.10.1，PostgreSQL 18.7，Wrangler 4.177.0 本地运行时。全程使用生成的测试密钥和隔离数据。下表中的通过仅适用于所列范围。未连接生产、未发布到 Cloudflare、未使用真实用户订阅或发送外部通知。

## 覆盖表

| 项 | 交付和证据 | 剩余边界 |
| --- | --- | --- |
| 0.1 | Cargo 工作区、Hub 镜像、Agent、监控 WASM、Vite 均已构建。Compose 启动并通过 ready | 公网连通未测 |
| 0.2 | 空库迁移、应用角色授权、隔离恢复、六项 Rust 测试与 CI 定义 | GitHub Actions 未触发。运行角色仍有跨模块读写权 |
| 0.3 | tests/capacity.py、monitor.mjs、xboard.py 及下方协议对照 | SQLite 与本机耗时不等于实际云费用 |
| 0.4 | 控制台本地边缘入口、登录和详情刷新，旧前缀 404 | 预览和生产发布及真实回退未执行 |
| 1.1 | 组与动作、角色、密钥、会话、审计。跨组拒绝、只读流量角色、排队后撤权实测 | 菜单随动作派生，组为逻辑标签。没有独立菜单编辑器、多组成员管理或 MFA |
| 1.2 | 一次性注册、凭据分离、拒绝重复注册、撤销和能力提升测试 | 主控到 Worker 之间有策略同步延迟，尚未测操作系统重启 |
| 1.3 | 两种 Linux 容器和 Mac 原生 Agent 获取概况。模拟重复领取和重复回执 | 长时间失联后状态核对需要人工介入 |
| 1.4 | 离线校验、候选清单、逐机任务和升级守护。tests/upgrade.sh 模拟失败回退 | 未用两版真实二进制演练，守护只核对主控重连，未自动编排升级批次 |
| 2.1 | CPU、内存、磁盘、进程、网络、条件式 GPU 与连接数。实时订阅和 60/2/60 切换实测 | GPU、多个真实浏览器与长期高频开销待测。实时提频需等下次采样 |
| 2.2 | 本地白名单的 HTTP(S)、TCP、ICMP 和 TLS 探测，服务驱动状态，模拟 3 地 10 个目标 | 真实运营商线路、证书临期和服务资源细分未验证。仅记录逐次失败，未做专用三网报表 |
| 2.3 | 分目标阈值、静默、区域升级、恢复、站内事件、Webhook、Telegram、SMTP。独立本地 Webhook 实测 | 真实 Telegram、SMTP、按收件人分流、逐渠道精确投递去重和断连细分仍需完善 |
| 2.4 | D1 汇总与清理、小时加权、覆盖窗口计数、重算、用量估算、6 小时补齐 | 无 24 小时云实测。跨 31/45 天按小时查询代码存在，缺测可视化、自然月边界和超大下钻分页仍需验证 |
| 3.1 | 主机概况、进程、网络、日志和单层文件清单。真实文件读写、冲突、越界、链接拒绝 | 256 KiB 上限，不支持分片续传、任意层级及跨主机真实日志排障 |
| 3.2 | Docker、Podman、Compose、systemd、launchd 发现和显式本地驱动。缺失引擎保留既有清单 | 自动识别 Compose 标签、Quadlet 去重及 Mac 虚拟机启动顺序未全面实现或验证 |
| 3.3 | 实例默认只读、按指纹接管、解除保留服务、复核修订版和本地绑定 | 外部共享资源变化必须由本地维护者核实 |
| 4.1 | 制品、摘要、平台、配置、策略和目标快照，CI 同键重放测试 | 资产需提前准备，未自动拉取 Release 或解析任意 Compose 项目 |
| 4.2 | Mac 隔离驱动执行摘要校验、切换、版本核对。示例驱动和 HTTP/TCP 检查 | 真实原生单元、跨平台容器发布和新装残留清理待验证。通用驱动不保留自定义容器参数 |
| 4.3 | tests/release.py 模拟三台主机，逐机串行、四种失败策略和原编号重领通过 | 实际进程崩溃、网络分区后核对和现场恢复需人工处理 |
| 4.4 | 零变更拒绝、双重审批、策略漂移失效、异常恢复暂停均实测 | 配置和数据兼容性需本地驱动和责任人确认 |
| 4.5 | 按服务环境限制的 CI 密钥、事件重放、手动、自动和审批、结果读取 | 仅提供查询结果，未集成外部流水线回调 |
| 5.1 | 机器、独立节点、分组、路由、启停和主机服务绑定 | 节点协议限 Shadowsocks。组按字符串维护，路由按 JSON 传递 |
| 5.2 | 具名订阅、组和节点去重、换链、禁用、到期、配额、待同步标识 | 换链不撤销已下载的 UUID。所有离线客户端立即失效无法保证 |
| 5.3 | 按时段、订阅和节点汇总，重置记录、并发重传、等额真实用量和重置后上报实测 | 缺事件号只能标记核对。超额状态可读，尚无单独主动配额提醒 |
| 6.1 | 上游 Linux ARM64 程序通过测试传输适配，单节点及机器模式取得配置与一条授权，REST、WS 均实测 | 外部原版不能直连无版本 API，实际转发、设备同步、离线重放和机器模式最终撤权待验 |
| 6.2 | 11 个样本均有结构断言，两个内核校验通过 | 单一协议、基础模板。客户端版本协商及上游全部高级功能未覆盖 |
| 6.3 | 已测 Clash Verge 2.6.0 附带的 mihomo 可执行文件 | 未改动已安装用户客户端。Clash Verge Rev 与 sing-box for Apple 的真实导入、手动和自动更新均未验证 |
| 6.4 | 受管节点复用发布，检查关联快照、新发布、连接探测和通信 | 未自动安装真实节点或对共享实例做联动回滚 |
| 7.1 | Linux ARM64、模拟 x86_64、macOS ARM64、浏览器权限、原生文件和并发回归 | Intel Mac、Linux 物理机、发行版矩阵和真实服务驱动待验 |
| 7.2 | 停机、独立告警、恢复补齐、备份恢复与上报重放均有下方证据 | 云上 D1、实际节点断线保持和设备恢复未覆盖 |
| 7.3 | 提供镜像定义、示例、安装、发布、恢复、接口与测试说明 | 无预编译分发包、无生产配置和部署，尚不能作为生产验收结论 |

## URL 与浏览器证据

`python3 tests/paths.py` 扫描 Axum 与节点路由、Agent、控制台调用、Worker 和部署文件，得到 56 种路径。将参数替换为测试编号后，对每种路径附加三种旧前缀逐一实发 GET，另外验证 12 个节点路径中间插入版本段的负例，均为 404。7 个受保护的无版本读接口登录后返回 200，无凭据为 401。写入成功、鉴权与冲突由 e2e.py、release.py 验证。

| 实际本机请求 | 结果 |
| --- | --- |
| GET /ready、GET /me、GET /hosts、GET /subscriptions | 就绪和合法管理凭据 200 |
| POST /sessions、POST /enrollments、POST /agent/register | 首次 200，重复注册 401 |
| GET /v1/me、GET /v2/hosts、GET /api/v1/me、GET /api/v2/server/config | Hub 404，无重定向 |
| POST /sample、POST /v1/sample、POST /api/v2/history | Worker 合法样本 200，后两项 404 |
| GET /releases/20、GET /subscriptions/10 | 本地 Static Assets 导航 200 |
| GET /v1/hosts、GET /api/v1/me、GET /v2/subscriptions | 本地边缘入口与 Vite 均 404 |

`node tests/browser.mjs` 使用独立无头 Chrome 会话，验证运维登录、发布与订阅详情刷新、390 像素视口和旧路径拒绝。测试需要 CONSOLE_ORIGIN 指向本地 Vite，BOOTSTRAP_KEY 只用测试值，PLAYWRIGHT 可指定隔离安装的模块绝对路径。Vite 构建时依赖中的 use client 指令产生两条非阻塞提示，类型检查与浏览器回归通过。

## 兼容矩阵

对照 [Xboard 固定提交](https://github.com/cedar2025/Xboard/tree/d826a3b32f73bde24acce2a3ab033c6538ce121d/app/Protocols) 各同名格式入口。tests/e2e.py 在 .local/lab 的独立目录生成两个本地节点的样本，不提交可用链接和密码。以下仅表示结构断言或指定内核检查。

| 6.2 样本 | 检查和结果 |
| --- | --- |
| Clash | 两条代理，mihomo -t 通过 |
| ClashMeta | 两条代理，mihomo -t 通过 |
| General | Base64 解码得到两条 SS URI |
| Loon | 两条 Shadowsocks 配置行 |
| QuantumultX | Base64 解码得到两条协议配置行 |
| Shadowrocket | Base64 解码得到两条 SS URI |
| Shadowsocks | SIP008 servers 两条、用量字段正确 |
| SingBox | 两条 outbounds，sing-box check 通过 |
| Stash | 两条代理，尚未用真实客户端加载 |
| Surfboard | Proxy 段与两条加密参数行 |
| Surge | Proxy 段与两条加密参数行 |

实测命令为 `mihomo -d "$LAB" -t -f "$LAB/ClashMeta"`、同命令改为 Clash，以及 `sing-box check -c "$LAB/SingBox"`。内核分别为 mihomo Meta 1.19.35 和 sing-box 1.14.12。只运行配置检查，不启动系统代理、网络隧道或修改用户配置。

[外部节点 v1.13 面板客户端](https://github.com/cedar2025/Xboard-Node/tree/v1.13/internal/panel) 固定了带版本的上游请求行。tests/xboard.py 在无网 Linux 容器内保留原始二进制和上游路径，通过本地测试管道归一化请求行，仅向回环 Hub 发送无版本路径。不存在 Hub 版本别名或跳转。生产集成仍需要上游客户端侧的路径适配。执行 `python3 tests/xboard.py "$XB_BINARY"`，提供经校验的 Linux ARM64 程序，分别在未设置 NODE_WS 和设置为 ws://127.0.0.1:19818/api/server/ws 时测试。配置和 user 字段按上游 client.go、types.go 对照，推送按 ws.go 对照。隔离容器报缺少默认网卡，但两种模式均启动一个测试节点。修正空列表被上游忽略的问题后，单节点记录 users removed -1，机器模式缺少同等确认。5.3 的 traffic 增量、重传和同额报告为程序生成的独立测试，不把它认作实际转发证据。

## 性能、恢复与异常

- `python3 tests/e2e.py` 使用 Python ThreadPoolExecutor，12 个并发线程，回环 HTTP，单次请求建立连接，两个节点向同一订阅发送 200 笔不同事件，各重放一次。每笔上传 10、下载 40 字节，去重后共 10000 字节。之后测试手动重置和新上报。最终 Compose release 构建记录 400 次共 0.135 秒，2961.0 次/秒，P50 3.39 毫秒，P95 7.43 毫秒。原生 debug 主控一轮为 0.227 秒，1762.1 次/秒，P50 4.72、P95 7.97 毫秒。短时本机数据不外推到公网或长期容量。
- `node tests/monitor.mjs` 使用本地 MONITOR_URL 和 CONTROL_KEY，Worker WEBHOOK 指向 http://127.0.0.1:19819/alert。30 个并发模拟 Agent 各发 1 个主机样本，其中 3 个各带 10 个探测目标，最后一轮共 56 毫秒。重复序号 409，错误凭据 401。订阅前、订阅期间、断开后返回 60、2、60 秒。连续失败后区域、多地与两次恢复均抵达独立本地接收器。
- `python3 tests/capacity.py` 用同一 D1 表结构在内存 SQLite 中加速模拟 30 天，每 300 秒 30 台主机加 30 个探测序列。518400 行耗时 1.514 秒，表 88698880 字节，唯一索引 15478784 字节。新增和删除各 17280 行耗时 0.070 秒，表共 34560 次变动，计入一份索引约 69120 次。未包含额外服务、其他应用、告警、Worker 请求和 DO 运行时费用。
- 与 Worker 相连的原生主控从 10:12:08 到 10:22:13 UTC 停止 605 秒，期间真实注册的本机测试身份直发样本，收到独立故障和恢复 Webhook。恢复前在本地 D1 注入连续 72 个历史窗口，每窗 10 字节并回退隔离归档游标。恢复后得到 6 条小时汇总，重复同步仍为 720 字节。该演练包含开发时重启本地 Worker，不能证明 Worker 持续在线 SLA。
- `LAB_DB=hub-lab-测试编号 sh tests/restore.sh` 针对专用 Docker Desktop 本机容器做 pg_dump 和 pg_restore。新库与原库 13 表摘要和行数一致，最后一轮包括 23 台测试主机、95 个任务、29 条发布、12 条订阅、803 份上报、6 条小时汇总。另一次恢复后用同一测试事件重放，duplicate 为 true，历史合计仍为 10050 字节。
- Linux 交叉构建使用 cargo-zigbuild 0.25.1、Zig 0.14.1，命令为 `cargo zigbuild --locked -p agent --target aarch64-unknown-linux-gnu.2.28 --target x86_64-unknown-linux-gnu.2.28`。执行 `python3 tests/linux.py`，由 Docker Desktop 的 Python 3.12 Linux 隔离容器经测试回环管道运行两种二进制。Mac 原生用真实 Rust Agent 与临时文件、模拟驱动。未读取真实服务的日志或配置。
- 6 个 Rust 单元测试覆盖本地能力、过期和协议、文件冲突与链接、区域状态、分桶、归档与四种策略。tests/release.py 进一步通过真实 Hub 和数据库运行三目标协议测试，验证暂停、逆序全回滚、回滚后继续、人工处理、拒绝、双审批及过期快照。tests/upgrade.sh 使用独立假程序验证失败恢复。
