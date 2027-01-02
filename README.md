# Server Hub

本项目采用 [GNU GPL 第 3 版](LICENSE)（GPL-3.0-only）。独立数据与第三方材料遵循[各自许可和归属说明](THIRD_PARTY_NOTICES.md)。

一个供小型主机群使用的运维台。Rust 主控和 PostgreSQL 存储授权、任务、服务发布、节点、订阅、流量和长期指标。Agent 通过出站连接领取任务，另向独立监控端上报数据。管理人员从同一个 React 站点操作。[客户门户](docs/portal.md)提供多语方案、账户安全和商业运营，默认关闭商业入口。[下单、资金与履约](docs/payments.md)支持本地验收，外部收款默认关闭。

分层目录、真实请求链、实体映射和批量查询证据见[分层与持久化](docs/layers.md)。生产使用前请阅读[逐项验收与限制](docs/verification.md)、[接口与权限](docs/api.md)和[安装与恢复手册](docs/operations.md)。外部节点使用[定版客户端构建](docs/node.md)，Hub 只接受无版本路径。当前互通协议限定为 Shadowsocks AES-128-GCM。

监控排查、独立展示授权、主题与桌面小组件见[监控控制台](docs/monitor-console.md)。服务交付、节点重置、站内信和公告见[服务中心与站内信](docs/service-center.md)。仅需单向采集的 Windows、OpenWrt 和 NAS 设备可参考[轻量采集器](deploy/reader/README.md)。

## 本机快速启动

需要 Rust stable（已测 1.100）、Node.js 24 或 26、npm 和 Docker Compose。所有命令从项目根执行。首次生成独立本机环境文件，已有文件时停止。命令不会输出密钥。

```sh
umask 077
test ! -e deploy/.env && (
  for name in DB_OWNER_KEY DB_APP_KEY BOOTSTRAP_KEY PORTAL_APP_KEY PORTAL_KEY SETTLEMENT_KEY HOOK_KEY FULFILL_KEY ROUTING_SIGNING_KEY; do
    printf '%s=%s\n' "$name" "$(openssl rand -hex 32)"
  done
  printf '%s\n' CONSOLE_ORIGIN=http://127.0.0.1:5173 PORT=8080 ROUTING_PUBLIC_ORIGIN=http://127.0.0.1:8080
) >deploy/.env
docker compose --env-file deploy/.env -f deploy/compose.yaml up --build -d
curl -fsS http://127.0.0.1:8080/ready
cargo build --locked -p agent
cd console
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

空白 PostgreSQL 只需上述环境变量。一次性 migrate 服务自动建库、初始化角色、迁移两个 Schema 并核验授权，成功后启动低权限主控。要同时启动门户，在 up 前加入 `--profile portal`。等待就绪后访问 [运维台](http://127.0.0.1:5173)。从本机私密环境文件读取 BOOTSTRAP_KEY 登录，立即给成员单独签发密钥。管理页只持有短时会话。首次迁移之后修改环境值不会自动重置数据库中的管理员密钥。停止时使用同样的 Compose 参数加 `stop`，保留数据卷。未配置独立监控端时，管理与 Agent 任务仍可运行。

### 本地监控与原生运行

```sh
rustup target add wasm32-unknown-unknown
cargo install worker-build --version 0.10.0 --locked
cd monitor-worker
npm ci --ignore-scripts
umask 077
test -e .dev.vars || printf 'CONTROL_KEY=%s\n' "$(openssl rand -hex 32)" >.dev.vars
npx --yes wrangler@4.177.0 d1 execute hub-history --local --file schema.sql
npx --yes wrangler@4.177.0 dev --local --port 8787
```

本地 D1 和 Durable Object 存储保存在该目录的 .wrangler。给原生主控设置 MONITOR_URL=http://127.0.0.1:8787 和相同 CONTROL_KEY。容器内回环指向容器自身，使用容器时要配置它能够访问的监控地址。给控制台设置独立、浏览器可访问的 VITE_MONITOR。监控地址和主控地址都不加尾斜杠。通知配置见手册。

原生部署使用专用 PostgreSQL 18。Hub 和 Portal 均支持随启动自动建库及 `migrate` 一次性模式，镜像已包含两条 SQLx 迁移和授权脚本。生产建议用单独的初始化作业，业务容器只注入各自的低权限 DATABASE_URL 和应用配置。详见[数据库引导与升级](docs/database.md)中的变量、Compose 和 Kubernetes 示例。

只在个人隔离环境使用以上示例。多用户机器请用受限配置文件和 libpq 的 PGSERVICE，避免把连接串放进命令参数。生产前端和 API 入口需要 HTTPS，并在代理、错误追踪及监控平台关闭查询串、订阅路径、请求头与正文日志。

构建控制台时设置 VITE_HUB 和 VITE_MONITOR。静态 Worker 的 HUB_ORIGIN 和 MONITOR_ORIGIN 须分别与其完全相同，不带路径或末尾斜杠。仓库里的 .invalid 是占位符。生产只配置 HTTPS。监控 Worker 的 CONSOLE_ORIGIN 与主控一致。生成的 monitor-worker/build 由 worker-build 产生，不纳入版本管理。

升级前请看[迁移与恢复](docs/operations.md)。升级时核对 Hub 的 21 条与 Portal 的 32 条独立历史。核对主机身份代次、事件游标、通道故障状态和只读任务核验记录。监控端先应用追加式 schema.sql。先在恢复制品上验证旧数据，遇到不完整归属、空值或冲突中的发布锁应先核对事实，不要自动授予权限或删除锁。

## 组件与依赖

| 目录 | 边界 |
| --- | --- |
| shared | 无数据库或 HTTP 依赖的任务协议、能力映射、摘要与时钟 |
| database | 两个后端共用的 PostgreSQL 连接、引导锁、SQLx 迁移、授权及只读验证 |
| hub-api | Axum 路由、身份与主机、发布、监控归档、节点、订阅格式及流量模块。SeaORM 管理业务实体与读写，由 SQLx 管理 21 个顺序迁移，沿用现有 PostgreSQL 库 |
| portal | 独立 React 商店、ICU 语言包、账户、结算、财务与服务。只通过同源 /api 连接门户 |
| portal-api | 门户、独立验签监听、私有结算进程、portal Schema、SQLx 迁移和 SeaORM 实体 |
| agent | 本地策略、文件、服务适配、采集与探测。只依赖共享协议与系统工具 |
| monitor-worker | workers-rs 负责请求入口、限长、认证、分桶与告警状态。JavaScript 对接 Durable Objects、实时连接与独立通知，Drizzle 封装 D1 |
| console | React、TypeScript、Tailwind 和 shadcn 风格的本地 Button 组件（Radix Slot、CVA）。仅依赖公开 HTTP 和 WebSocket 契约 |
| deploy | Compose、本地策略样本、按平台安装、升级守护和逐服务驱动 |
| tests | 仅供隔离数据和回环服务的跨组件测试 |

## 自动化检查

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build --workspace --locked
cargo build -p monitor-worker --release --target wasm32-unknown-unknown --locked
(cd console && npm ci && npm run build)
(cd portal && npm ci --ignore-scripts && npm run build)
node --test tests/edge-routing.mjs tests/portal-edge.mjs
(cd monitor-worker && npm ci --ignore-scripts && worker-build --release --no-opt && node --check index.js)
node tests/graph.mjs
node tests/snapshot.mjs
python3 tests/layers.py
python3 tests/capacity.py
sh tests/upgrade.sh
```

完整联调会写入测试数据。请只对专用空库运行。把 BIND 设为 127.0.0.1:19818，导出测试 BOOTSTRAP_KEY，先启动主控再运行下列命令。测试资产保存在 .local/lab 下，使用随机隔离目录。自动检查工作流只监听相关目录的拉取请求和手动触发。

```sh
python3 tests/paths.py
python3 tests/e2e.py
python3 tests/release.py
python3 tests/commands.py
python3 tests/accounting.py
python3 tests/clients.py
python3 tests/files.py
python3 tests/native.py
```

监控端采用每主机每窗合并写入，告警投递独立于 D1 历史归档。容量约束和故障边界见[预算与恢复说明](docs/monitoring-budget.md)。更多命令与验证边界见[实测记录](docs/verification.md)。

空白路由库会一次性登记[默认分流方案和上游目录](docs/routing-defaults.md)。分流来源、外部模板的显式导入、受限格式与依赖签名见[分流说明](docs/routing.md)。数据来源及协议边界见[第三方声明](THIRD_PARTY_NOTICES.md)。
