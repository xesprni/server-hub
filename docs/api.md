# 协议与权限

对外路径均无版本段。请求和响应使用 JSON，订阅下载除外。Agent 消息带整数 protocol=1。无旧路径别名、跳转或内置版本代理。Hub 管理路由清单在 hub-api/src/controller/mod.rs，节点路由在 hub-api/src/controller/node.rs，监控清单在 monitor-worker/index.js。接口演示可直接运行 tests/e2e.py。

接口的层次、允许输出的敏感字段和数据库访问边界见[分层与持久化](layers.md)。规则同步、近期历史和事件接口仍接受单主机请求。主控归档任务也可用同一监控凭据按批发送不超过 30 台的 changes 或 hosts 数组。

## 管理身份

管理请求需 `Authorization: Bearer <个人密钥或会话>`。POST /sessions 只接受个人密钥并返回 session，POST /logout 使当前会话失效。服务端不接收 Cookie 登录。跨站写入不能依赖浏览器自动附送凭据，且 Origin 必须匹配单一 CONSOLE_ORIGIN。响应禁止共享缓存，常规管理请求返回 x-request-id。无效输入返回 400，错误凭据 401，无权限 403，资源不存在 404，状态冲突 409，过大 413，依赖不可用 503。

下表使用 {host} 等路径参数。时间除审计中的 ISO 时间外统一为 UTC Unix 秒。标识符为字母或数字开头的 1 至 80 位 ASCII，可含点、连字符和下划线。

| 请求 | 权限与字段 |
| --- | --- |
| GET /me | 当前主体、权限、组和可选流水线范围 |
| GET、POST /roles | admin。提交 name、permissions 数组、groups 数组。同名更新。可选 menus 为控制台菜单路径名数组，如 hosts、traffic，空数组按实际操作权限派生。隐藏菜单不替代服务端检查 |
| GET、POST /grants | admin。name、role、enabled 和可选 scope。每次提交替换个人密钥并注销旧会话。scope 非空限制为指定服务/环境的制品登记和结果查询 |
| GET /audit-events?before=123 | audit。倒序最多 100 条，不含任务正文或下载凭据 |
| POST /enrollments | admin。host、group，返回一次性 enrollment |
| GET /host-groups、PUT /hosts/{host}/group | 组内主机计数由 hosts 授权。移动主机需 admin，提交 group，有发布锁时先处理现有任务。移动使旧策略修订失效 |
| POST、GET /upgrades | upgrade 和全部目标组。提交有序 hosts 数组、version、digest。一次最多 30 台；失败、超时或授权变更时停止推进 |
| GET /hosts、GET /hosts/{host} | hosts 与主机组。含本地 caps、控制台 policy、运行时、最近心跳和注册状态 |
| PUT /hosts/{host}/policy、POST /hosts/{host}/revoke | admin。policy 为本地能力子集，撤销凭据后控制连接立即失效，独立监控撤销在同步生效后完成 |
| POST /hosts/{host}/tasks、POST /hosts/{host}/files | 目标组和下表能力。提交 op、可选 service、args，返回 id 和 url |
| GET /tasks/{task_id} | 原操作者或管理员，重新检查主机和操作权限。查询结果与截止状态 |
| GET /hosts/{host}/instances | hosts。显示发现结果和接管修订版 |
| POST /instances/{service}/adoption-preview | adopt。提交 host 获取实例、关联节点和 fingerprint |
| POST /instances/{service}/adoptions | adopt。host、fingerprint、adopted。解除接管不会停止运行实例 |

| 能力 | 操作 |
| --- | --- |
| monitor | summary、历史、实时监控、告警事件和用量 |
| diagnose | processes、network |
| discover | discover |
| logs、control | logs 或 start、stop、restart，需已接管 |
| read、write | list、read 或 write，需接管且文件在本地白名单中。args.path 为本地列明的相对文件路径，write 带 Base64 body 和当前 SHA-256 version，新文件用空串 |
| upgrade | upgrade，args 带 digest、version，只允许本地清单中的二进制 |
| deploy | 仅从发布状态机生成 deploy、rollback 任务，普通任务入口拒绝 |
| probe | Agent 本地与控制台均准许时按本机目标别名执行 |

主机 Agent 以一次性凭据 POST /agent/register，传 os、arch、version、caps 及 protocol，获得独立的 secret 和 monitor。使用 secret 轮询 POST /agent/poll，按任务号保存执行结果，以 POST /agent/result 提交 protocol、id、result。任务领取时复核成员权限、组、策略修订、接管与审批。Agent 校验动作、协议、截止时间和本地绑定。断线后原任务重发。崩溃导致结果不明时进入 unknown 并保留锁，需人工核实，不能猜测失败后继续发布。

### 幂等与分片

对任务、普通文件、发布、节点发布、审批动作、用量重置、接管和批次升级可发 Idempotency-Key 请求头，限标识符格式。按主体和动作隔离，同键不同内容为 409，权限变更后为 403。命令回执与副作用同事务提交，不缓存任何签发凭据的响应。默认保留 86400 秒（IDEMPOTENCY_SECONDS）。单主机普通未决任务默认 128 个（MAX_PENDING_TASKS），超出为 429。制品使用来源事件号去重，分片用传输号和片号去重。

| 请求 | 内容及结果 |
| --- | --- |
| POST /transfers | 必填 host、service、path、mode。写入用 write、字节数 size、sha256 和原版本 version（新文件为空串）；读取用 read。返回 transfer 标识。读取先等待返回的任务 url 获得 size、version |
| GET /transfers/{transfer} | 返回 meta、chunk、parts 和步骤 steps。续传时跳过 success，仍在执行的任务按原编号查询 |
| PUT /transfers/{transfer}/parts/{part} | 写入一片，提交 Base64 body 和分片 sha256；编号从零开始，最后一片允许短片，同编号异内容为 409 |
| POST /transfers/{transfer}/parts/{part} | 按需领取读取任务，向返回的任务 url 查询 Base64 字节、分片 sha256 与文件 version。每片复核版本，客户端以 ReadableStream 顺序消费并累积校验 |
| POST /transfers/{transfer}/complete | 写入片全部成功后才可提交，等待 Agent 整文件校验、旧版本比较和同目录重命名。同一提交的重放返回原任务号 |
| POST /transfers/{transfer}/cancel | 停止未提交传输。已进入提交步骤时拒绝取消，以免将不确定结果误报为已取消 |

分片为 128 KiB。默认每主机最多 4 个活动传输（MAX_TRANSFERS，上限 16），MAX_FILE_BYTES 最多 32 MiB，TRANSFER_SECONDS 默认 1800，最大 86400。各阶段绑定原操作者、主机与服务修订。传输表不保存正文，原始字节仅在限期任务、浏览器或 Agent 私有缓冲中。文件根逐段拒绝链接，目录由本机预建。网页续传需保留当前会话并重新选择同一文件；浏览器最后将流合并为有上限的 Blob，不提供匿名静态文件地址。直接在线编辑限 256 KiB。

## 发布与流水线

| 请求 | 约束 |
| --- | --- |
| GET、PUT /release-policies | policy 和目标组。service、environment、hosts 有序数组、mode（manual、auto、approval）、strategy（pause、all、continue、manual），可选 grace、timeout |
| GET、POST /artifacts | register。service、environment、version、event、kind、digest、os、arch、config、compatible。kind 支持 docker、podman、compose、package、github。摘要为 64 位十六进制。重复主体与 event 同内容返回既有结果，内容冲突拒绝 |
| POST /releases/preview、POST /releases | deploy 与全部目标组，提交 artifact 数字编号。人工恢复另带 recovery 对象，包含 owner、steps、verify。额外审批只作用于当前发布 |
| GET /releases、GET /releases/{release_id} | deploy、approve、exception 或 register。受主机组及流水线 scope 限制 |
| POST /releases/{release_id}/decisions | action 为 approve、reject 时需 approve，exception 需单独权限。禁止自批。暂停时 deploy 可 retry、skip、rollback、abort |

主机与服务联合加锁，每次派发一个目标。自动发布还需要 deploy。制品登记人只能按已配置的范围触发，无法修改策略。普通审批与恢复例外分别记录。HTTP、TCP 和版本检查由独立于分布式监控的 Agent 驱动执行。全回滚按目标各自的旧版本逆向恢复，不还原数据库和业务卷。

## 节点、订阅及流量

| 请求 | 约束 |
| --- | --- |
| POST /machines | nodes。创建机器身份，返回一次性 key |
| GET、POST /nodes、PATCH /nodes/{node_id} | nodes。name、address、port、grp、enabled、routes，可带 machine。关联 host 与 service 另需主机可见与接管。手动节点无主机权限 |
| GET /node-groups | nodes。列出已有组名 |
| GET、POST /subscriptions、GET 或 PATCH /subscriptions/{sub_id} | subscriptions。name、nodes 编号数组和 groups 名称数组，支持 enabled、expires、quota 字节、period 秒。零值表示无到期、无限额或无周期 |
| POST /subscriptions/{sub_id}/rotate-link | rotate。一次返回新链接，旧链接失效。节点认证标识与历史用量保持 |
| POST /subscriptions/{sub_id}/rotate-credential | rotate。替换节点协议身份，保留下载链接与用量。旧设备需重新刷新 |
| POST /nodes/{node_id}/deploy-preview、POST /nodes/{node_id}/deploy | nodes、deploy 和目标组。提交 artifact，预览列出影响节点，发布复用通用审批及回滚 |
| GET /quota-events | traffic。每订阅与重置周期最多写入一条超额事件 |
| POST /subscriptions/{sub_id}/reset | reset。保留旧单据和重置事件，按时间和上报编号建立新边界 |
| GET /traffic | traffic。可用 subscription、node、from、until 筛选。左闭右开，按订阅和节点汇总 |
| GET /subscribe/{token} | 仅下载配置。可选 format、group。支持 UA 识别、ETag、subscription-userinfo。失效、无可用节点和旧令牌均返回 404 |

节点单独认证，GET 查询或 POST JSON 中提供 token 和 node_id，机器模式提供 machine_id 和按需指定的 node_id。基础路径为 /api/server，GET config、user，POST handshake、machine/nodes、machine/status、report，GET ws 升级连接。单节点轮询也提供相同前缀下的 UniProxy/config、UniProxy/user、UniProxy/push、UniProxy/alive、UniProxy/status。管理会话不接受节点密钥。仅凭据摘要入库，节点协议所需 UUID 需可恢复，须对磁盘和备份加密。

report 的 traffic 对象使用订阅编号字符串映射到 [上行增量, 下行增量]。可选 event 用于按节点去重，可选 at 标记采样时间。缺少稳定事件号时保存每笔并在 unkeyed 中标记，不凭字节数删重。停用在下一次节点同步后才可能阻断已有配置，离线端撤权需核实。上游客户端固定版本段与本项目无版本路径的差异见验收记录。

## 监控

GET /notifications 仅返回获授权组的站内事件与邮件尝试和送达时刻。PUT /monitor-settings 需要 admin，提交 window 秒和 retention 天；窗口须整除一小时，下一 UTC 整点切换，缩短保留期会影响下一次滚动清理。GET /metrics/summary 接受 host、source 和对齐 UTC 整点的 from、until，返回缺测小时、覆盖率、实际样本成功率和字节总数。当前未完成小时单独处理，不混入完整小时统计。近期窗口按来源读取，内部每页 1000 行，单次不超过 32 天、50000 行。

管理端按主机组访问 GET /metrics?host=demo&step=1h&from=0&until=3600，source 默认 host。step=5m 查询近期 D1。GET /incidents、/usage、/channels、/alert-rules、/probe-targets 都带 host 查询参数。PUT /alert-rules 和 PUT /probe-targets 需要 rules 及目标组。提交 host 与 rules 或 probes。规则可按目标覆盖。

```json
{"host":"demo","rules":{"idle":60,"fast":2,"offline":180,"failures":3,"channels":["webhook","smtp"],"recovery":true,"muteUntil":0,"probes":["website"],"targets":{"website":{"max":1500,"failures":3,"priority":"critical"}}}}
```

主控以 CONTROL_KEY 对独立 Worker POST /configure、/history、/incidents、/usage、/ticket、/settings。Agent 使用监控专用凭据 POST /sample，携带 host、递增 seq、at 和 samples。控制台从主控 POST /monitor-ticket 获取 60 秒一次性票据，以 /live?ticket=… 打开限定主机的 WebSocket，最长 15 分钟。Worker 独立判断告警，主控按事件编号补录并按 UTC 小时重算历史。
