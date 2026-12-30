# 安装、发布与恢复

## 分层版本升级

主控通过 SeaORM 1.1.20 访问 PostgreSQL，底层 SQLx 0.8.6 沿用原连接池与迁移账本。升级前备份，按原步骤执行 migrate，确认前九个迁移的校验值一致并应用 0010 至 0012。旧数据若缺失主体、任务修订或计量值，迁移会拒绝继续，须在隔离恢复库核实来源后再修正。运行角色仍使用 deploy/runtime.sql。不要导出 ORM 自动生成的建表语句覆盖旧库。Worker 在 monitor-worker 目录执行 npm ci --ignore-scripts 后再构建，Drizzle 0.45.4 映射已有三张 D1 表，schema.sql 仍是初始化入口。监控侧先升级以同时接收单机和批量请求，再升级 Hub；整组回退时反向操作。

## 配置边界

- 数据库采用 PostgreSQL 18 的单个 hub 库。Compose 中 postgres、migrate、grant、hub 依次就绪。DB_OWNER_KEY、DB_APP_KEY、BOOTSTRAP_KEY 使用不同的本地随机十六进制值。服务身份没有建库和迁移授权，不得修改或删除审计。开发时可显式设置 DATABASE_URL 和 BIND。
- 控制台只有 VITE_HUB、VITE_MONITOR 两个公开构建变量。给预览与生产分别提供独立地址、数据库、密钥和 D1 绑定，切勿共用注册凭据。CONSOLE_ORIGIN 须精确匹配浏览器来源，包括端口。
- Worker 与主控共享独立的 CONTROL_KEY。Worker 环境中的 WEBHOOK 使用 HTTPS，生产禁止明文 HTTP 与回环接收地址，回环接收器只在独立测试入口可用。Telegram 使用 TELEGRAM_KEY、TELEGRAM_CHAT。主控使用 SMTP_HOST、SMTP_USER、SMTP_PASS、SMTP_FROM、SMTP_TO 走 TLS。未设置 SMTP_HOST 时生产邮件发送关闭。SMTP_ROUTES 为接收人别名到地址的本地 JSON 映射，Worker RECIPIENTS 对应别名下可配置 webhook 和 chat。管理员只选别名，不提交接收端密钥。上线前须在本地验证所有别名。独立通知每事件、每渠道记录尝试、状态和成功时间，失败指数退避，接收端应按事件编号去重。本地测试专用的 SMTP_TEST_PORT 限定 127.0.0.1 且禁止同时提供 SMTP 凭据，TEST_TELEGRAM_ORIGIN 只接受 127.0.0.1 端口且不附带令牌。两者均不得在生产中启用。主控不可用期间需保留至少一种 Worker 直发渠道。
- 主控默认请求体上限 512 KiB，超时 15 秒。MAX_REQUESTS 默认 96，DB_POOL 默认 16，SESSION_SECONDS 默认 3600，ENROLL_SECONDS 默认 600，TASK_SECONDS 默认 300，RELEASE_SECONDS 默认 900，RESULT_TTL 默认 3600。非发布任务暂存正文和回执以便传输，超时清除。审计只保存元数据。即使在测试环境，也要限制状态目录、数据库和转储的读取权限。
- SYNC_SECONDS 默认 120，ARCHIVE_DAYS 默认 365。主机 OFFLINE_SECONDS 默认 90，节点 NODE_OFFLINE_SECONDS 默认 180。配置 NODE_WS 后，握手返回 WebSocket 地址，公网仅使用 wss。NODE_SYNC 默认 5 秒，NODE_PUSH 和 NODE_PULL 默认 60 秒。
- Worker 的 WINDOW 默认 300 秒，须整除 3600 且至少 60。RETENTION_DAYS 默认 30。WRITE_BUDGET、WARN_RATIO 是预算与预警比例，示例 100000、0.8 只供试算。修改窗口或保留期限前，先检查未归档记录，评估写入、清理、连接、服务与事件规模。

## Agent

1. 在本机登录，选择接入主机。主机标识和组名均用稳定的短标识。注册凭据只显示一次，默认 10 分钟内有效。
2. 复制 deploy/policy.example.json 到内容受限的本机目录。修改 hub、monitor、state，使用 0700 的私有状态目录和 0600 策略文件。将 caps 收窄到需要的能力。引擎列表只保留已安装且获授权的运行时。Agent 运行用户能读取的内容和可用的系统服务权限同样构成上限。不要为只读发现把用户加入具有完整控制权的引擎组。
3. 在各目标编译环境运行 `cargo build --locked --release -p agent`。离线包按 agent-linux-aarch64、agent-linux-x86_64、agent-macos-aarch64、agent-macos-x86_64 命名，保留经独立核实的 SHA256SUMS。给 deploy/install-agent.sh 设置 PACKAGE_DIR、全新 PREFIX、POLICY 后执行。该脚本只校验、安装和输出版本，不修改开机启动项。
4. 本地开发也可直接运行 `target/debug/agent /绝对路径/policy.json`。首次通过进程环境注入 ENROLLMENT。确认收到主控与监控身份后移除注册密钥。保留 state 下的身份、任务记录和上次回执。不要复制到第二台机器。主控和监控分别重试连接。
5. 需要升级时将可信候选二进制放在文件管理无法访问的路径，把 SHA-256 到绝对路径的映射加入策略 upgrades。由本机服务管理器运行 deploy/supervise.sh，设置 STATE 和 PREFIX。先创建只有一台测试机的升级批次。Agent 校验摘要与版本，再由守护脚本验证新进程在 UPGRADE_WAIT 秒内连回主控，否则恢复原程序。控制台“探针升级”按有序主机列表创建批次，服务端在前一台回报新版本后才派发下一台。启用了监控的候选程序须先用原监控身份成功上报。候选探测期间不领取运维任务。二进制和映射的写权限仅给安装人员。不要在任务中传 URL、脚本或密钥。

### 服务与文件

发现的运行实例默认只读。可操作的服务必须在本机 services 中逐一绑定。示例以一个专用原生测试服务为例。将占位摘要替换为已准备制品的实际值。用户端服务名、驱动、二进制目录、可编辑数据、Agent 策略和身份目录需要物理隔离。

```json
{
  "services": {
    "example": {
      "runtime": "systemd",
      "kind": "package",
      "name": "example",
      "user": "example",
      "driver": "/srv/hub-managed/example/driver.sh",
      "http": "http://127.0.0.1:9100/health",
      "files": "/srv/hub-managed/example/editable",
      "allowed": ["app.conf"],
      "recoverable": true,
      "artifacts": {
        "<SHA256>": {"config":"base","file":"/srv/hub-managed/example/artifacts/<SHA256>"}
      }
    }
  }
}
```

驱动与同目录 service.conf 仅由本地管理员维护。根据 deploy/service.conf.example 核实 NAME、BASE、RUNTIME、PROJECT、DOMAIN、IMAGE。配置文件对执行用户可信，服务、挂载、依赖和恢复条件必须在本地审查。启用 serviceMetrics 可定期检查驱动状态。禁止将密钥、Agent 策略、驱动、启动项或其他服务数据放入可编辑目录。文件根须为独占的真实目录，拒绝链接、硬链接、子路径和不在清单中的文件。在线编辑最多 256 KiB，分片传输默认最多 32 MiB。可在 allowed 列出多层相对路径，例如 site/app.conf。目录必须由本机预建。逐段打开目录描述符，读写时拒绝软链接、硬链接及非普通文件。写入用原 SHA-256 做冲突检测。任意本地特权进程并发替换目录属于剩余风险。

受控驱动约定为 status 返回当前摘要或 absent，check 检查新旧制品，apply 切换，restore 恢复。参数是已登记的摘要、原版本和配置编号。不能从管理 API 设置驱动路径或命令。默认只允许预置且核实的系统服务单元和专属容器。本地临时程序演练在测试目录替换命令适配器。正式驱动仅接受已列明的服务管理器。

- Docker、Podman 使用本地专属容器。驱动先验证不可变镜像和 PLATFORM，再创建带精确 ID 的候选容器。切换时保留原实例，回滚时恢复原 ID。已有运行容器如无本地接管标记会被拒绝。EXTRA、COMMAND 是受信本地 Bash 数组，必须按业务核实网络、卷、环境、命令和端口。旧容器留作恢复使用，管理员需按自己的保留策略处理。Compose 需要 Python 3，检查目标服务的已解析配置，拒绝源码构建、共享命名空间、继承和 volumes_from，禁止构建、自动拉取与启动依赖。
- 原生程序包或 GitHub Release 资产可由流水线提前放入 artifacts，文件名为 SHA-256。也可在本地制品映射中提供 file 和固定 url，Agent 最多接收 256 MiB，验证通过才落到目标。只允许 HTTPS 或回环 HTTP，不跟随重定向；需要重定向或鉴权的外部 Release 资产请通过本地可信镜像或预置文件。程序入口使用 BASE/program。原生服务管理器的单元、启动用户和启动条件须先在目标主机配置。容器镜像预拉取到本机，按摘要选择。只允许明确批准的目标平台和配置组合。CONFIGURED=yes 时采用本地 configs/配置编号 的快照，恢复时一并还原 runtime.conf。自定义驱动除策略、同目录 service.conf、compose.yaml 以外的共享配置应列入 bindingFiles。
- 确认应用、配置与数据可恢复后才设置 recoverable 和 compatible。无法保证恢复时必须单独审批。自动回滚策略下，新装失败只撤销本次生成且标识匹配的实例与配置。人工策略或恢复受阻时保留现场。不得用程序回滚覆盖业务数据。多节点共用服务时需要逐项核对预览范围。
- 最小验证顺序为发现、预览、接管、配置服务与环境策略、登记制品和预览发布。只有主机组、授权、目标快照、本地清单、版本和健康检查均满足后才可推进。新关联的受管节点还需后续成功发布及节点通信，驱动必须配置本地 HTTP 或 TCP 检查。

## 备份与恢复

先停止向专用主控写入，使用受限的 PGSERVICE 或 libpq 服务文件，单库备份。仅对全新隔离库恢复。以下命令不包含连接凭据。

```sh
umask 077
pg_dump -Fc --file=hub.dump hub
createdb hub_restore_review
pg_restore --exit-on-error --no-owner -d hub_restore_review hub.dump
```

校验主体、授权、主机与实例、发布目标、任务、订阅与节点、流量及归档进度。为恢复库单独授权，不要把恢复实例连到真实节点或监控端。使用相同事件号复投已处理流量，结果应为 duplicate。核对小时汇总和原始事件时刻后再决定是否切换。保留原库与原版镜像。主控升级先备份再运行迁移；旧程序仅在模式兼容时可直接切回。破坏性模式变更要在隔离恢复验证后另行安排。

## 独立发布边界

控制台构建输出在 console/dist，静态入口由 console/edge.js 按路由白名单处理。Worker 的 wrangler.toml 中 D1 标识是本地占位，实际环境需要逐一绑定 D1、初始化 schema.sql、配置 Durable Object 迁移和独立密钥。生产流程需用组织批准的发布系统分别记录组件、公开配置、制品摘要与版本。先验证预览环境的跨域、深链接、组件版本和告警，回退时只选择对应组件的上一版本并保留存储。不要以本地测试替代云端容量、升级兼容和外部通知验证。此项目没有自动部署作业。

## 超时、凭据和故障处理

- 浏览器 UI 的静态资源与脚本返回都附安全头。控制台构建地址与边缘连接白名单必须同步。禁止将密钥置入前端变量。生产主控与 Worker 分别从保密配置读取真实地址与密钥。运行身份为 hub_app，建库身份单独使用。迁移后重新应用 runtime.sql，新表默认不授权。该应用身份仍能读写多模块数据，不能把数据库开放给普通运维身份。
- PEER_RPS 与 CREDENTIAL_RPS 默认分别 2000 和 1000，每桶可短时使用两秒额度，最多登记 16384 桶。来源为真实 TCP 对端，不读取转发头，代理后需在受信入口另设客户端限速。匿名拒绝只做进程内聚合，已认证的越权拒绝独立审计。代理日志须去除订阅路径、查询字符串与凭据头。
- 监控访问变更随权限事务登记，提交后推送，后台每 2 秒重试。实时票据一次性、60 秒内兑换，会话有效期与 15 分钟取短，空闲连接由 15 秒闹钟检查。Worker 不可达时须按残留时限处置。CONFIG_SECONDS 默认 5，SYNC_SECONDS 默认 120，RECHECK_SECONDS 默认 900。监控规则修订不会使发布、文件任务失效。
- SMTP 批次独立调度。MAIL_SECONDS 默认 5，MAIL_ATTEMPTS 与 Worker MAX_ATTEMPTS 默认 8，最多 20。逐次写回，dead 标志或 D1 终态 -1 表示需人工核查。超时且对端实际接收时仍有重复风险，应按事件 ID 和 Message-ID 去重。D1 按保留期分批处理指标、事件和投递记录。OTHER_DAILY_WRITES 可预留非指标类写入。预算模型计入数据和两个索引的写入与删除，不能替代云账单。
- Agent 的 downloadTimeout 默认 300 秒，连接 10 秒、读取空闲 30 秒。interfaces 可明确列出计费网卡。默认过滤回环、桥、隧道和常见容器接口。保留旧文件所有者与非特权模式，不复制特权位。保留前任容器的精确标识，下一次切换仅清退已核对身份且停止的更早前任。RETAIN_PREVIOUS 设为 all 可交由本地运维处理。升级试运行每秒重试，STOP_WAIT 默认 5 秒，仅对守护脚本自己的候选进程超时终止。
- 卡住的升级批次标为 stalled，继续禁止重叠批次。核实原任务与真实程序版本，由原 Agent 补报确认。不得为重试直接改库。发布任务的 queued 超时为 paused，sent 超时为 unknown。先检查再次上线后的原回执，或由有权人员发起只读 inspect。确认前不会自动释放锁。
- 无法恢复联络的主机必须先完成物理或运行级隔离，兼顾网络、凭据、旧进程与可写挂载，保存独立证据。主机已撤销、任务已过期且仍为 unknown 才接受 fence。两名不同的在职管理员各自向同一决策路径提交 action=fence、task、host、service、isolated=true 与相同 evidence_sha256。第二次核对原确认人、修订和锁后才可终止。平台不具备独立验证物理隔离的能力，缺证据时保持锁定。发生旧回执、版本漂移或重注册要重新评估，禁止强制解锁。
