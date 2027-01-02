# PostgreSQL 引导和升级

Hub 与 Portal 使用同一专用 PostgreSQL 18 集群和目标库。两份镜像均包含两个 Schema 的不可变 SQLx 迁移、运行授权和履约桥接。即使只启用 Hub，也应准备完整的五套运行凭据。首次启动不用创建目标库、手工执行 SQL 或挂载脚本目录。

## 运行方式

首次升级到含[默认分流目录](routing-defaults.md)的版本也需要运行引导或 migrate。私有表 `hub_bootstrap.routing_seed` 只记录一次安装或保留决定。运维备份与恢复应包含该表。运行账号没有该表的读写权限。

- **生产及升级**。把引导变量只交给一次性作业。执行 `hub-api migrate` 或 `portal-api migrate` 中任意一个。成功退出后，业务进程只需自己的 DATABASE_URL 和应用配置。失败时不要放行新实例。
- **直接启动**。给 Hub 或 Portal 主进程同时设置引导变量和本服务的低权限 DATABASE_URL。完成同一流程并关闭全部引导连接，才会创建运行池、监听 HTTP 和启动后台作业。进程环境仍然包含启动时注入的秘密，生产环境建议使用前一种方式。
- **低权限启动**。完全移除 BOOTSTRAP_DATABASE_URL。每个服务只用当前运行账号，在只读事务内校验两条迁移链、状态和权限。缺库、落后、历史损坏、对象不全、提权或凭据错误均拒启。显式 migrate 需要引导连接。fulfill、hook、settle 只接受相应的低权限配置。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| DATABASE_URL | 必填。包含协议、角色、百分号编码的口令、主机和单个目标库名的 PostgreSQL URL。Hub 主程序与其 migrate 用 hub_app，Portal 主程序与其 migrate 用 portal_runtime。工作进程分别用 hub_fulfill、portal_hook、portal_settlement。 |
| BOOTSTRAP_DATABASE_URL | 单独的 PostgreSQL 管理连接，指向与 DATABASE_URL 相同的主机、端口和目标库，可在目标库尚不存在时配置。当前实现需要专用集群管理员，负责创建数据库和角色、检查 pg_authid、移交旧对象、切换属主、建立受保护的验证投影。严禁把管理连接放进 DATABASE_URL。 |
| BOOTSTRAP_MAINTENANCE_DB | 已存在的公共维护库，默认 postgres，必须与业务库不同。同一集群的所有实例必须指定相同维护库。 |
| BOOTSTRAP_TIMEOUT_SECONDS | 引导总时限，默认 120 秒，可设 1 至 3600 秒。包含等待数据库、锁、迁移和核验。 |
| DB_APP_KEY、PORTAL_APP_KEY | 新建 hub_app、portal_runtime 时使用的原始口令。 |
| FULFILL_KEY、HOOK_KEY、SETTLEMENT_KEY | 新建 hub_fulfill、portal_hook、portal_settlement 时使用的原始口令。 |
| BOOTSTRAP_KEY | 初次写入 Hub 管理员凭据，仅存摘要。已有管理员不变。 |
| DB_NAME、DB_OWNER_KEY | 仅 Compose 使用。目标库名默认 hub。管理口令用于 PostgreSQL 容器及 migrate 作业，Compose 据此组装 URL。 |
| PORTAL_KEY | Portal 应用加密密钥，单独生成并备份，不传给迁移程序。 |

从 [环境示例](../deploy/.env.example) 或 [快速启动](../README.md) 开始。每个密钥使用独立随机值。Compose 的 URL 插值使用 64 位十六进制字符串。原生部署的初始口令和管理员密钥为 32 至 256 字节，不含控制字符。口令中的特殊字符在 URL 中按 UTF-8 百分号编码，在独立密钥变量中传原文。不要把 URL 或密钥写进命令参数、日志、镜像或前端。关闭数据库语句和绑定参数日志，跨主机连接要验证服务端证书。

库名与账号采用小写 ASCII 字母或下划线开头，随后只允许小写字母、数字、下划线，最长 63 字节。禁止 pg_ 前缀、模板库及 postgres 业务库。运行身份由历史函数的 session_user 合同固定。允许的查询参数为 sslmode、sslrootcert、sslcert、sslkey、application_name，禁用 PGOPTIONS 和连接串中的用户、库名、主机及角色覆盖。

## Compose

从项目根目录运行，先按快速启动生成受限的环境文件。下面的启动命令也会运行一次性作业。单独运行 migrate 适合在发布窗口预先完成升级。

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile portal config -q
docker compose --env-file deploy/.env -f deploy/compose.yaml build migrate
docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm migrate
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile portal up --build -d
```

数据库仅使用命名卷。新卷先启动维护库。migrate 成功退出后才启动业务容器。删除 portal profile 可只启动 Hub。配置 CONSOLE_ORIGIN 和 PORTAL_ORIGIN，按需开启客户写入，支付默认关闭。不要在终端展示展开后的完整配置。

## Kubernetes

[Pod 示例](../deploy/bootstrap-pod.yaml)使用与 Hub 业务容器相同的镜像和入口。部署时把 Pod 的 spec 放入 Deployment 的模板，替换示例镜像、来源和 Secret 引用。由密钥管理器提供三个独立的 Secret。

- hub-bootstrap 只含 BOOTSTRAP_DATABASE_URL、BOOTSTRAP_KEY 和五个新建登录口令。维护库和超时可通过 initContainer 的 env 设置。
- hub-runtime-db 只含 hub_app 的 DATABASE_URL。
- hub-runtime-config 只含 BIND、CONSOLE_ORIGIN 等运行配置。

Portal 同样可使用自己的镜像和 portal_runtime 的 DATABASE_URL 运行初始化，主容器另注入 BIND、PORTAL_KEY、PORTAL_ORIGIN。initContainer 完成后主容器不继承它的环境。多副本也可使用单独的迁移 Job。应用角色无权更改迁移历史或进行 DDL。

## 升级、锁和故障

1. 备份并在隔离恢复库演练，保留原角色与属主，排空旧版写入。已有登录密码不会随重启修改。轮换时由管理员更新数据库和对应的运行 Secret。角色在集群级共享，不同目标库必须使用同一组身份和口令。不要与无关租户混用集群。
2. 管理连接先检查维护库中的 pg_database。仅缺库时创建，并发创建只接受 42P04 与 23505，随后仍须接入目标库。连接最多尝试 7 次，每次最多 3 秒，退避由 100 毫秒加倍至 1.6 秒。认证失败及其他永久错误直接退出。
3. 维护库事务锁先串行化集群角色。目标库直连在一个事务中持有同名 PostgreSQL advisory lock，覆盖角色、Schema、增量 SQL、权限及核验。以 hub_owner 在 public 执行 21 份迁移，以 portal_owner 在 portal 执行 32 份。两套 _sqlx_migrations 独立验证成功标记、顺序及 SHA-384 校验和。Hub 从 0017 跳至 0022 是既有版本约定。
4. 初次迁移会移交清单内的旧 Hub 对象，保留历史记录和业务数据。完成后收敛角色、表、列、序列和函数权限。hub_bootstrap.history 仅投影版本、成功状态、校验和与所属链，state 保存版本条数和授权及目录摘要。验证通过的重启不会重写账号、管理员、DDL 或台账。授权偏移时可重新执行 migrate，修复后仍与原目录不符则回滚。
5. 出错时根据脱敏阶段、迁移版本和 SQLSTATE 检查连通性、权限、锁等待和发布版本。建库本身不在事务内，失败后可能留下空库。其余变更同事务回滚，断开直连释放锁。修复基础设施或配置后可重新执行。遇到脏记录、历史缺口、校验不符或结构异常时，保留现场、核对发布物与备份，禁止改写历史、直接删除条目、以高权限启动服务或自动降级。恢复步骤见[运维手册](operations.md)。

## 本地复验

仅在本地 Docker Unix socket 下使用空白测试资源。编译工作区调试程序及两份 Release 程序后执行 `python3 tests/bootstrap_ci.py`。脚本自行生成测试口令、回环端口和独立卷，覆盖多进程冷启动与升级、只读运行、权限矩阵、回滚和拒启。另用 `tests/portal_ci.py` 和 `tests/shop_ci.py` 复核兼容性，特性和编译顺序见 CI。用已构建的本地 HUB_IMAGE 和 PORTAL_IMAGE 执行 `python3 tests/bootstrap_compose.py` 验证实际编排、启动和重启。测试环境变量 LAB_CONTEXT 可选择 default 或 desktop-linux。
