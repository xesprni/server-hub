# 协议与权限

客户接口见[门户合同](../portal-api/contracts/README.md)，运营接口与权限见[商业运营](portal.md)。[结算与回调](payments.md)使用独立身份。管理、门户和回调监听器相互隔离，路由完整清单见 [routes.tsv](../tests/routes.tsv)。


对外路径均无版本段。请求和响应使用 JSON，订阅下载除外。Agent 消息带整数 protocol=1。无旧路径别名、跳转或内置版本代理。完整路由清单在 tests/routes.tsv，模块各自装配管理路由，节点路由在 hub-api/src/nodes/routes.rs，分流管理和下发见[分流规则](routing.md)，监控外部清单在 monitor-worker/src/ingress.rs，内部对象协议在 monitor-worker/index.js。接口演示可直接运行 tests/e2e.py。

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
| GET /hosts、GET /hosts/{host} | hosts 与主机组。含本地 caps、控制台 policy、运行时、最近心跳和注册状态。只有 monitor 时仅返回获准主机编号、组和详情中的探测别名 |
| PUT /hosts/{host}/policy、POST /hosts/{host}/revoke | admin。policy 为本地能力子集，撤销凭据后控制连接立即失效，独立监控撤销在同步生效后完成 |
| POST /hosts/{host}/tasks、POST /hosts/{host}/files | 目标组和下表能力。提交 op、可选 service、args，返回 id 和 url |
| POST /tasks/{task_id}/inspect | 原操作者或管理员，当前服务、主机组与能力均需满足。写入核验另需读权限。只读任务返回 id、url 和状态。不接受自选路径或结论 |
| POST /tasks/{task_id}/fence | 限已物理隔离、撤销且过期的非发布 unknown 任务。两名不同在职管理员分别提交同一 host、service、isolated=true、evidence_sha256，复核后标为 resolved |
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
| read、write | list、read 或 write，需接管且文件在本地白名单中。list 省略 args.path 时列出授权根，指定相对子目录时列出其可见项。read 和 write 的 args.path 只接受授权的相对文件路径。write 带 Base64 body 和当前 SHA-256 version，新文件用空串 |
| upgrade | 只能经 POST /upgrades 生成。普通任务入口拒绝，二进制须在本地清单 |
| deploy | 仅从发布状态机生成 deploy、rollback 和只读 release_check 任务，普通任务入口拒绝 |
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
| GET、POST /artifacts | 登记需 register，列表允许 register、deploy、approve 或 exception，按策略下的目标组裁剪。service、environment、version、event、kind、digest、os、arch、config、compatible。kind 支持 docker、podman、compose、package、github。摘要为 64 位十六进制。重复主体与 event 同内容返回既有结果，内容冲突拒绝 |
| POST /releases/preview、POST /releases | deploy 与全部目标组，提交 artifact 数字编号。人工恢复另带 recovery 对象，包含 owner、steps、verify。额外审批只作用于当前发布 |
| GET /releases、GET /releases/{release_id} | deploy、approve、exception 或 register。受主机组及流水线 scope 限制 |
| POST /releases/{release_id}/decisions | action 为 approve、reject 时需 approve，exception 需单独权限。禁止自批。暂停时 deploy 可 retry、skip、rollback、abort |

主机与服务联合加锁，每次派发一个目标。自动发布还需要 deploy。制品登记人只能按已配置的范围触发，无法修改策略。普通审批与恢复例外分别记录。HTTP、TCP 和版本检查由独立于分布式监控的 Agent 驱动执行。全回滚按目标各自的旧版本逆向恢复，不还原数据库和业务卷。

## 节点、订阅及流量

| 请求 | 约束 |
| --- | --- |
| GET、POST /machines | nodes。创建传 grp，非管理员限授权组，返回 id 与一次性 key。列举仅见本人且当前组可见的机器，管理员可查看全部。旧版无归属记录仅管理员管理 |
| POST /machines/{machine_id}/rotate-key、POST /machines/{machine_id}/revoke | nodes 加机器归属。轮换只显示一次新密钥。撤销禁用机器身份，单节点凭据独立 |
| POST /nodes/{node_id}/rotate-key、POST /nodes/{node_id}/revoke | nodes、目标组、关联机器及主机权限。撤销也禁用节点，重新轮换后仍需显式启用 |
| GET、POST /nodes、PATCH /nodes/{node_id} | nodes。name、address、port、grp、enabled、routes，可带 machine。关联 host 与 service 另需主机可见与接管。手动节点仍需节点组授权。创建或改绑时检查旧归属和新归属，支持 DNS、IPv4、无方括号 IPv6 |
| GET /node-groups | nodes。列出旧版业务权限范围，用于兼容原接入工具 |
| GET /api/nodes | nodes。沿用主机和业务授权，扩展地区、在线状态和多分组，支持 unassigned=true 与 after |
| GET、POST /api/node-groups | 全局管理员。分组清单、健康统计、未分组数量及创建 |
| GET、PATCH、DELETE /api/node-groups/{node_group_id} | 全局管理员。明细、修改及受引用保护的删除 |
| POST /api/node-groups/{node_group_id}/members/batch | 全局管理员。加入和移出一个或多个节点 |
| GET、POST /subscriptions、GET 或 PATCH /subscriptions/{sub_id} | subscriptions。name、nodes 编号数组和 groups 名称数组，支持 enabled、expires、quota 字节、period 秒。零值表示无到期、无限额或无周期 |
| POST /subscriptions/{sub_id}/rotate-link | rotate。一次返回新链接，旧链接失效。节点认证标识与历史用量保持 |
| POST /subscriptions/{sub_id}/rotate-credential | rotate。替换节点协议身份，保留下载链接与用量。旧设备需重新刷新 |
| POST /nodes/{node_id}/deploy-preview、POST /nodes/{node_id}/deploy | nodes、deploy 和目标组。提交 artifact，预览列出影响节点，发布复用通用审批及回滚 |
| GET /quota-events | traffic。每订阅与重置周期最多写入一条超额事件 |
| POST /subscriptions/{sub_id}/reset | reset。保留旧单据和重置事件，按时间和上报编号建立新边界 |
| GET /traffic/reports | traffic。按 node、before 查看原始顺序、采样、接收与入账时刻和 unkeyed。隐藏去重摘要及凭据 |
| GET /traffic | traffic。可用 subscription、node、from、until 筛选。左闭右开，按订阅和节点汇总 |
| GET /subscribe/{token} | 仅下载配置。可选 format、group。支持 UA 识别、ETag、subscription-userinfo。失效、无可用节点和旧令牌均返回 404 |

节点单独认证，GET 查询或 POST JSON 中提供 token 和 node_id，机器模式提供 machine_id 和按需指定的 node_id。基础路径为 /api/server，GET config、user，POST handshake、machine/nodes、machine/status、report，GET ws 升级连接。单节点轮询也提供相同前缀下的 UniProxy/config、UniProxy/user、UniProxy/push、UniProxy/alive、UniProxy/status。管理会话不接受节点密钥。仅凭据摘要入库，节点协议所需 UUID 需可恢复，须对磁盘和备份加密。

report 的 traffic 对象使用订阅编号字符串映射到 [上行增量, 下行增量]。可选 event 用于按节点去重，可选 at 标记采样时间。缺少稳定事件号时保存每笔并在 unkeyed 中标记，不凭字节数删重。停用在下一次节点同步后才可能阻断已有配置，离线端撤权需核实。上游客户端固定版本段与本项目无版本路径的差异见验收记录。

## 监控

GET /monitor-overview、GET /metrics/trends 和 POST /monitor-fleet-ticket 按 monitor 和主机组及本机能力授权。展示授权的 GET、POST /display-grants 、POST /display-grants/{name}/revoke 和 POST /display-grants/revoke-all 仅限显式启用时由管理员操作。独立监听器只有匿名资源状态的只读接口与静态资源，详见[监控控制台](monitor-console.md)。

GET /notifications 仅返回获授权组的站内事件与邮件尝试和送达时刻。PUT /monitor-settings 需要 admin，提交 window 秒和 retention 天；窗口须整除一小时，下一 UTC 整点切换，缩短保留期会影响下一次滚动清理。GET /metrics/summary 接受 host、source 和对齐 UTC 整点的 from、until，返回缺测小时、覆盖率、实际样本成功率和字节总数。当前未完成小时单独处理，不混入完整小时统计。近期窗口按来源读取，内部每页 1000 行，单次不超过 32 天、50000 行。

管理端按主机组访问 GET /metrics?host=demo&step=1h&from=0&until=3600，source 默认 host。step=5m 查询近期 D1。GET /incidents、/usage、/channels、/alert-rules、/probe-targets 都带 host 查询参数。PUT /alert-rules 和 PUT /probe-targets 需要 rules 及目标组。提交 host 与 rules 或 probes。规则可按目标覆盖。

```json
{"host":"demo","rules":{"idle":60,"fast":2,"offline":180,"failures":3,"channels":["webhook","smtp"],"recovery":true,"muteUntil":0,"probes":["website"],"targets":{"website":{"max":1500,"failures":3,"priority":"critical"}}}}
```

主控以 CONTROL_KEY 对独立 Worker POST /configure、/history、/incidents、/usage、/ticket、/settings、/revoke-live。Agent 使用监控专用凭据 POST /sample，携带 host、递增 seq、at 和 samples。控制台从主控 POST /monitor-ticket 获取 60 秒一次性票据，以 /live?ticket=… 打开限定主机的 WebSocket，最长 15 分钟。Worker 独立判断告警，主控按事件编号补录并按 UTC 小时重算历史。

## 状态、重试与权限

- 文件步骤与普通任务共享主机在途上限，超额返回 429。所有读取片完成或空文件元数据确认后自动结束。原创建人可在授权修订变化后取消尚未进入提交的操作，管理员可回收他人未提交的失效传输，待执行任务会转 cancelled 并清空正文。Agent 下一次有效轮询按活动传输集合回收暂存文件。上传提交时不可取消，重放先查原任务。
- 仅登记的流水线在 approval 模式可生成 pending。审批后由另一个有 deploy 权限的用户提交 action=start。已获执行权限的发起人仍可沿用原自动推进流程。策略、制品、实例或目标修订变化使旧快照失效，执行前复核审批人。审批人不可自批，例外审批人可拒绝相应申请。
- 已发送的发布失联后进入 unknown 并保留互斥。普通 abort、skip 和 retry 不可跳过核验。向原决策路径提交 `{"action":"inspect","task":123}`，以事件中的最近任务号为准。只读核验确认版本、绑定和健康后进入 paused，按情况 rollback、skip 或 abort。blocked 的 retry 只重试回滚。机器永久隔离时见运维手册的双人确认要求。
- 节点停用、撤销或密钥轮换后旧身份无法调用受保护接口。WS 下一同步周期重查，机器无成员时返回合法空集合。受管节点只有后续成功发布、启用状态和内核运行确认同时满足才变为 ready。未就绪节点可报告启动状态，不得提交非空计量。
- 采用数据库时钟划分活跃配额。新报告的首次实际接收时刻决定入账周期，源 at 保留在历史查询，早于接收 30 秒以上标记 clock_skew，超前超过 30 秒拒绝。重复的同事件、同摘要仍按首次入账返回，延迟重放不会跨期扣两次。配额按左闭右开窗口计算。重置只读取锁定订阅的已提交水位。旧报告保留原时间，未提供 event 的增量保留每一笔并单列。
- Quantumult X 默认下发纯文本。需要兼容已固定的 Xboard Base64 输出时使用 `?format=quantumultx&encoding=base64`。Clash 家族提供可选组。GET 下载允许第三方 Origin，但没有授予其它来源读取后台响应的权限。先核对订阅与节点状态，再比较包含流量元数据的 ETag。有效命中返回 304，私有缓存每次须重新验证。
- 可在规则的 resources 数组选择 memory、gpu、load、disk、rx、tx、connections、processes。相应来源用 resource- 前缀，例为 resource-memory。CPU 默认主机序列为 host，服务为 svc- 开头，可用值为 0 或 1。可在 targets 为不同序列设置 max、failures、priority、channels、recipient、muteUntil、recovery。探测别名最多 27 个，不能占用系统来源。没有成功观测时延迟为 null。

## 游标

列表保持原有数组结构。下一页使用本页最后一条记录的实际值，空数组表示结束。主机、实例、节点、机器用 after=id，主机组与节点组用组名，角色及账号用 name，策略用 scope。发布、制品、升级、订阅、审计和报告用 before=id。事件和通知按 before=at 与 after=id 组合倒序，配额事件用 before=at、after=subscription、reset=reset_report，流量用 after=subscription 与 after_node=node。时间序列按 from 和 until 分段。监控内部历史使用 cursor 对象，内容为 at、host、source 三个排序字段，每页最多 1000 行。组权限先于分页检查。

### 并发和断线恢复

- 普通 write、file_finish、start、stop、restart 超时且不能判断现场结果时不再自动执行。查看原任务后请求 inspect。只有当前 Agent 确认服务绑定、核验挑战、原任务编号和文件原版或目标版本，或明确运行状态，才会标记 resolved。它表示现场已核实，不能证明原操作成功。查不到可靠证据时继续阻断相同主机服务上的变更。管理员不得用未核实的证据放行。
- 已切换的失败目标必须先回滚。后来的 unchanged 只说明该次尝试未改变状态。排队回滚超期或鉴权失败为 blocked，retry 只能重发回滚。已发回滚失联仍为 unknown。
- 规则表单先读取 GET /alert-rules?host=主机名，使用返回的 revision 随同 host、rules 提交。过期编辑返回 409。仅监控角色获得的简版主机信息不能用来替代规则快照。
- 主控内部 /history 与 /incidents 携带 hosts 和 epochs（主机到预期代次的映射）。前者返回 epochs、rows、pending，旧指标只属于第零代。后者带 after 序号，按入库顺序续传，返回 epochs、events、cursor、more。缺席、错代和存在待刷帧的主机不能据此提交空小时。/ticket 和 /usage 也核对 generation。先升级监控端，再切换主控。主控与 PG 事件同事务推进逐主机水位，非增量的旧请求保留查询最近事件的能力。监控接入和降级详见[监控预算与恢复](monitoring-budget.md)。

- Agent 在 POST /agent/result 携带 protocol、id、result。已超期、取消和重复的同身份旧结果获得消费确认，不能反复应用。激活升级候选还需返回 activate=true。跨主机任务返回 404，已撤销凭据返回 401。控制核验需带原任务号、挑战、两次一致的运行状态和 samples=2。resolved 的 applied 记录 start、stop 或文件目标是否达到，restart 保留空值。
- POST /api/server/report 的计量确认包含正整数 report。已提交的同一事件及内容重放返回 duplicate=true。具名错误码和 HTTP 状态必须一起判读。400 invalid_usage、403 usage_unbound、409 event_conflict 要保留凭据以外的原包待核。400 future_usage 等待时间校正。401、普通 403、429、服务故障与缺少确认不得判作已入账。详见[节点恢复](node.md)。

## 分组、分流方案和订阅工作台

[工作台接口契约](routing-workspace.md) 说明分组纳管与权限边界、草稿并发校验、语义对比、服务端命中模拟、双模式交付及客户托管约束。
