# 安装、发布与恢复

## 分发与分流

发布源码、二进制、静态站点和镜像时保留 [GPL-3.0-only 正文](../LICENSE)、[第三方声明](../THIRD_PARTY_NOTICES.md)与适用的依赖通知，并为实际交付的版本提供完整对应源码和构建说明。两个运行镜像的通知目录均为 `/usr/share/licenses/server-hub`。维护产品和客户网站的 RouteViews、RIPE NCC RIS 资料署名、官方标识和说明，发布基于观测结果的报告时也应保留。提供付费服务或在网站使用主标识前，运营方须核对并满足[来源方的特别条款和标识规定](../THIRD_PARTY_NOTICES.md)。独立数据各有许可。

首次部署按[默认分流](routing-defaults.md)准备持久签名密钥、客户端可达的 HTTPS 源和出站网络，在任一默认主方案同步全部来源后签发。旧库升级保留原方案，备份须包含种子台账。

发布静态站点时保留 `shared/web/static-notices.mjs` 供 Wrangler 打包。两站只读提供 `/LICENSE`、`/THIRD_PARTY_NOTICES.md`、`/bundled-licenses.json` 和清单内的 `/LICENSES/` 文件。门户还提供两份字体 OFL 文本。新增第三方文件时同步更新清单，验证构建包和边缘 GET 字节、HEAD 响应以及缺件处理。未列入清单的文件不会经许可入口发布。

## 分层版本升级

主控通过 SeaORM 1.1.20 访问 PostgreSQL，底层 SQLx 0.8.6 沿用原连接池与迁移账本。升级前备份，按[数据库引导与升级](database.md)执行一次 migrate，核实两条完整历史。旧数据若缺失主体、任务修订或计量值，迁移会拒绝继续，须在隔离恢复库核实来源后再修正。分权范围见[门户与分权部署](portal.md)。不要导出 ORM 自动生成的建表语句覆盖旧库。Worker 在 monitor-worker 目录执行 npm ci --ignore-scripts 后再构建，Drizzle 0.45.4 映射三张原表与新增的 metric_frames、incident_feed，schema.sql 仍是初始化入口。监控侧先升级以同时接收单机和批量请求，再升级 Hub；整组回退时反向操作。

## 配置边界

- 数据库采用 PostgreSQL 18 的单个 hub 库。Compose 在 postgres 健康后运行 migrate，成功后启动 hub。门户配置启动 portal-api 和 delivery。显式开启收款时另按[支付部署](payments.md)启动 settlement 和 payment-hook。所有角色使用不同的随机凭据，运行账号不能创建对象、直接读取迁移表或修改历史审计。部署步骤与授权回退见[门户与分权部署](portal.md)。

- 控制台只有 VITE_HUB、VITE_MONITOR 两个公开构建变量。给预览与生产分别提供独立地址、数据库、密钥和 D1 绑定，切勿共用注册凭据。CONSOLE_ORIGIN 须精确匹配浏览器来源，包括端口。
- Worker 与主控共享独立的 CONTROL_KEY。Worker 环境中的 WEBHOOK 使用 HTTPS，生产禁止明文 HTTP 与回环接收地址，回环接收器只在独立测试入口可用。Telegram 使用 TELEGRAM_KEY、TELEGRAM_CHAT。主控使用 SMTP_HOST、SMTP_USER、SMTP_PASS、SMTP_FROM、SMTP_TO 走 TLS。未设置 SMTP_HOST 时生产邮件发送关闭。SMTP_ROUTES 为接收人别名到地址的本地 JSON 映射，Worker RECIPIENTS 对应别名下可配置 webhook 和 chat。管理员只选别名，不提交接收端密钥。上线前须在本地验证所有别名。独立通知每事件、每渠道记录尝试、状态和成功时间，失败指数退避，接收端应按事件编号去重。仅 lab 构建识别 SMTP_TEST_PORT，限定回环且禁止 SMTP 生产凭据。Webhook 和 Telegram 的替身由 tests/worker-entry.js 注入，不随生产入口打包。主控不可用期间需保留至少一种 Worker 直发渠道。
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

受控驱动约定为 status 返回当前运行摘要、明确停机态 stopped 或未安装态 absent。无法识别则失败。停机态不能通过发布健康检查。check 检查新旧制品，apply 切换，restore 恢复。参数是已登记的摘要、原版本和配置编号。不能从管理 API 设置驱动路径或命令。默认只允许预置且核实的系统服务单元和专属容器。本地临时程序演练在测试目录替换命令适配器。正式驱动仅接受已列明的服务管理器。

- Docker、Podman 使用本地专属容器。驱动先验证不可变镜像和 PLATFORM，再创建带精确 ID 的候选容器。切换时保留原实例，回滚时恢复原 ID。已有运行容器如无本地接管标记会被拒绝。EXTRA、COMMAND 是受信本地 Bash 数组，必须按业务核实网络、卷、环境、命令和端口。旧容器留作恢复使用，管理员需按自己的保留策略处理。Compose 需要 Python 3，检查目标服务的已解析配置，拒绝源码构建、共享命名空间、继承和 volumes_from，禁止构建、自动拉取与启动依赖。
- 原生程序包或 GitHub Release 资产可预置到本地，也可配置固定 file 和 url。Agent 的普通下载拒绝重定向。仅下方显式启用的 GitHub 资产模式接受受限跳转。每个二进制须预先核准 SHA-256，最大 256 MiB。原生程序入口为 BASE/program，启动单元须预先批准。容器镜像按本地不可变摘要和目标平台选择。
- 确认应用、配置与数据可恢复后才设置 recoverable 和 compatible。无法保证恢复时必须单独审批。自动回滚策略下，新装失败只撤销本次生成且标识匹配的实例与配置。人工策略或恢复受阻时保留现场。不得用程序回滚覆盖业务数据。多节点共用服务时需要逐项核对预览范围。
- 最小验证顺序为发现、预览、接管、配置服务与环境策略、登记制品和预览发布。只有主机组、授权、目标快照、本地清单、版本和健康检查均满足后才可推进。新关联的受管节点还需后续成功发布及节点通信，驱动必须配置本地 HTTP 或 TCP 检查。

## 备份与恢复

先停止向专用主控写入，使用受限的 PGSERVICE 或 libpq 服务文件，单库备份。仅对全新隔离库恢复。以下命令不包含连接凭据。

```sh
umask 077
pg_dump -Fc --file=hub.dump hub
createdb hub_restore_review
pg_restore --exit-on-error -d hub_restore_review hub.dump
```

校验主体、授权、主机与实例、发布目标、任务、订阅与节点、流量及归档进度。还原时应已在隔离集群配置原有角色，保留原始对象属主。将引导和运行连接同时指向恢复库，执行一次 migrate 以复核授权和两条历史。不要把恢复实例连到真实节点或监控端。使用相同事件号复投已处理流量，结果应为 duplicate。核对小时汇总和原始事件时刻后再决定是否切换。保留原库与原版镜像。主控升级先备份再运行迁移；旧程序仅在模式兼容时可直接切回。破坏性模式变更要在隔离恢复验证后另行安排。

## 独立发布边界

控制台构建输出在 console/dist，静态入口由 console/edge.js 按路由白名单处理。Worker 的 wrangler.toml 中 D1 标识是本地占位，实际环境需要逐一绑定 D1、初始化 schema.sql、配置 Durable Object 迁移和独立密钥。生产流程需用组织批准的发布系统分别记录组件、公开配置、制品摘要与版本。先验证预览环境的跨域、深链接、组件版本和告警，回退时只选择对应组件的上一版本并保留存储。不要以本地测试替代云端容量、升级兼容和外部通知验证。此项目没有自动部署作业。

## 超时、凭据和故障处理

- 浏览器 UI 的静态资源与脚本返回都附安全头。控制台构建地址与边缘连接白名单必须同步。禁止将密钥置入前端变量。生产主控与 Worker 分别从保密配置读取真实地址与密钥。运行身份为 hub_app，建库身份单独使用。由引导程序在迁移后收敛授权，新表默认不授权。该应用身份仍能读写多模块数据，不能把数据库开放给普通运维身份。
- PEER_RPS 与 CREDENTIAL_RPS 默认分别 2000 和 1000，每桶可短时使用两秒额度，TCP 对端表独立保留最多 8192 桶，凭据表仅在鉴权后登记，最多 16384 桶。容量满时按插入顺序替换旧桶。来源为真实 TCP 对端，不读取转发头，代理后需在受信入口另设客户端限速。匿名拒绝只做进程内聚合，已认证的越权拒绝独立审计。代理日志须去除订阅路径、查询字符串与凭据头。
- 监控访问变更随权限事务登记，提交后推送，后台每 2 秒重试。实时票据一次性、60 秒内兑换，会话有效期与 15 分钟取短，空闲连接由 15 秒闹钟检查。Worker 不可达时须按残留时限处置。CONFIG_SECONDS 默认 5，SYNC_SECONDS 默认 120，RECHECK_SECONDS 默认 900。监控规则修订不会使发布、文件任务失效。
- SMTP 批次独立调度。MAIL_SECONDS 默认 5，MAIL_ATTEMPTS 与 Worker MAX_ATTEMPTS 默认 8，最多 20。逐次写回，dead 标志或 D1 终态 -1 表示需人工核查。超时且对端实际接收时仍有重复风险，应按事件 ID 和 Message-ID 去重。D1 按保留期分批处理指标、事件和投递记录。OTHER_DAILY_WRITES 可预留非指标类写入。[预算模型](monitoring-budget.md)分别计入按主机合并帧、索引、清理、DO 检查点、闹钟和通知的预算，不能替代云账单。
- Agent 的 downloadTimeout 默认 300 秒，连接 10 秒、读取空闲 30 秒。interfaces 可明确列出计费网卡。默认过滤回环、桥、隧道和常见容器接口。保留旧文件所有者与非特权模式，不复制特权位。保留前任容器的精确标识，下一次切换仅清退已核对身份且停止的更早前任。RETAIN_PREVIOUS 设为 all 可交由本地运维处理。升级试运行每秒重试，STOP_WAIT 默认 5 秒，仅对守护脚本自己的候选进程超时终止。
- 卡住的升级批次标为 stalled，继续禁止重叠批次。核实原任务与真实程序版本，由原 Agent 补报确认。不得为重试直接改库。发布任务的 queued 超时为 paused，sent 超时为 unknown。迟到回执仅消费，由有权人员发起只读 inspect。确认前不会自动释放锁。
- 无法恢复联络的主机必须先完成物理或运行级隔离，兼顾网络、凭据、旧进程与可写挂载，保存独立证据。主机已撤销、任务已过期且仍为 unknown 才接受 fence。两名不同的在职管理员各自向同一决策路径提交 action=fence、task、host、service、isolated=true 与相同 evidence_sha256。第二次核对原确认人、修订和锁后才可终止。平台不具备独立验证物理隔离的能力，缺证据时保持锁定。发生旧回执、版本漂移或重注册要重新评估，禁止强制解锁。

## 本地白名单与可选适配器

- 现有 services 的 files、allowed 继续只授权列出的文件。可在本地对单个已接管服务显式增加 `"fileTrees":[{"root":"reports","extensions":["txt","log"],"depth":2}]`，允许浏览 reports 及下一层的指定后缀普通文件。沿用现有 read、write 能力及主机和接管权限。仅在允许读写整个对应范围时才配置此项。路径逐级使用目录描述符，拒绝链接、硬链接、隐藏组件、跨目录和策略重叠。目录深度 1 至 8，单次结果最多 512 项。原有未声明子树的目录不会自动获得新权限。
- 主机无 GPU 可读值时保留缺测和原因。支持 Linux NVIDIA 数值、可读 DRM busy/显存/温度，以及 macOS IOAccelerator 已公开的利用率和共享内存字段。硬件与权限不同可能只得到部分指标。进程权限和容器命名空间限制实际可见范围。
- Compose 的 describe 仅在本地解析目标服务，不返回展开后的环境。标为 build 时需提供经审批的外部镜像。解析异常保留旧发现记录。对于已有 Podman Quadlet 可在 services 中配置 runtime=quadlet、kind=podman、name=对应的 .service、quadletFile=本机受信 .container 文件绝对路径，engines 启用 podman 与 systemd。先比对配置、单元、容器名和摘要。只发现已声明定义，不扫描整机任意目录。
- deploy/quadlet-driver.sh 只适用于专属且已安装的单元。把文件复制到受信目录，在同目录 service.conf 指定 RUNTIME=quadlet、BASE、NAME、CONTAINER、QUADLET_FILE、PLATFORM、DOMAIN。DOMAIN 取 system 或 user。Agent 服务 JSON 的 domain 须与之相同，两处省略时都按 system。用户服务必须以对应用户的身份执行，检查其用户管理器可用。NAME 采用镜像仓库兼容的小写单元名。定义须明确采用 Pull=never 和专属本地别名 localhost/server-hub/单元名去除.service:managed，禁止其它单元共用。驱动只对匹配的本地镜像重标该别名并重启该单元，不负责安装、全局重载或拉取镜像。配置、启动条件和文件路径须本地预审，发现存疑时保持只读。
- 对已受信的 GitHub Release asset ID 可在本地制品映射中显式声明 githubAsset=true。URL 仅允许 api.github.com 的 HTTPS 仓库发布资产路径，数字 ID、无用户信息、无查询串。另设 private=true 才从 Agent 私有状态目录 github.token 读取本地令牌，要求文件与目录属主一致、仅属主可访问、无链接。令牌限最小只读权限。仅接受一次 302 跳往 release-assets.githubusercontent.com 的 HTTPS 地址，另建无认证请求，不透传令牌。地址或凭据不能从控制 API 下发。未经授权不使用真实仓库试验。参见 [GitHub 发布资产接口](https://docs.github.com/en/rest/releases/assets)。
- 节点默认每 15 秒以内合并心跳写入，NODE_CONTACT_SECONDS 受离线阈值的三分之一限制。读快照先完成授权事务，再跳过繁忙行更新联络时间。计量新事件按数据库首次接收时钟入账，授权和额度以同一事务提交。节点计量队列需要持久卷，详见 [node.md](node.md)。

## 升级核对

先在隔离副本验证表结构及事件水位，再依次更新监控端、主控、Agent 与节点客户端。历史事件的追加索引按 24 条一批重扫。旧索引代次不符时以新序号重新登记，原始事件和 ID 保持。迁移如中断，可按持久游标继续。不要手工提升水位。分区队列及状态目录需备份，勿复制到其他身份。

Agent 启动会核对每个服务的文件根与全部制品文件、升级二进制及绑定文件。下载目标须预建受信父目录。受限目录最多显示 512 项，单次最多扫描 65536 个目录项。文件根不得覆盖本地授权或驱动配置。只读控制核验连续取样，切换中、未知、驱动错误或绑定变化时继续保留互斥。用户级 Quadlet 只管理显式绑定的既有单元，无自动安装或全机扫描。
