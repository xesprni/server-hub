# 节点、分流方案与订阅工作台

## 权限与成员

原有 `nodes.grp` 和主机授权继续决定操作范围。节点分组使用独立编号，可跨业务范围，加入分组不会为操作员授予主机、凭据或分流权限。全局分组管理和富订阅工作台要求未限定流水线的管理员身份，菜单限制仍然生效。分流操作还会按方案的业务权限范围、授权订阅和规则源可见性重新校验。旧版业务组和订阅入口继续为受限角色提供服务。

- API-01 至 API-03 在 `/api/node-groups` 读取或创建分组，在 `/api/node-groups/{node_group_id}` 读取或修改单组。创建传入唯一的 `slug`、`name`、`description`、十六进制 `color`、`match_mode`、`rule_filter`、`member_ids` 和 `excluded_node_ids`。标识创建后固定，修改可读名称不会破坏旧业务映射。编辑或批量修改成员时回传 `revision`，旧版本将返回 HTTP 409。局部更新 `rule_filter` 会保留未提交的条件，清空条件需显式传空字符串或空数组。
- `explicit` 仅使用显式成员。`rule` 使用地区集合和名称关键词，两个条件同时满足才命中。`hybrid` 合并规则与显式成员。排除项优先。已吊销节点从显式和动态成员中排除。地区和名称变化会重新计算归属，同一事务更新受影响的非托管订阅变更时间。
- API-04 在 `POST /api/node-groups/{node_group_id}/members/batch` 提交互斥的 `add_node_ids` 和 `remove_node_ids`。节点录入和编辑也支持 `region_code`、`add_group_ids` 与 `remove_group_ids`。
- API-05 删除有引用分组会收到 HTTP 409 和 `references` 内的方案、订阅与套餐明细。再次 DELETE 可选择 `migrate_to_group_id` 或 `force_unbind`。成员写入、授权绑定、方案发布、套餐编辑与删除在同一事务锁下串行化。删除最后一个限定范围、强解绑后直接引用的策略组没有可用成员或首选变成拒绝时，停用相应方案并同步处理草稿。受影响套餐下架，解除不匹配或过期的分流绑定，重新上架前需核实方案。已购服务继续使用原始订单和客户身份。
- API-06 在 `GET /api/nodes` 使用 `unassigned=true`，返回可见节点的 `groups`、`region_code` 和 `online_status`。

## 方案版本与判定

API-07 在 `spec.node_group_ids` 限定可用节点的并集，在 `spec.proxyGroups[].members` 使用 `{"kind":"node_group","group_id":42}`。方案的业务组约束操作员和规则源访问。交付时对已授权订阅的有效节点应用方案分组交集，允许跨物理业务组。受限操作员仍需覆盖整份授权。托管链接仅在订单身份、版本、暂停状态和实际绑定全部核验后使用该服务自己的成员集。显式单节点仍要求绑定授权订阅。成员首位决定默认选项，保留原有的环路、八层深度、正则预算、客户端差异和签名检查。

API-08 与 API-09 使用 `/api/routing/plans/{plan_id}` 下的操作。

| 方法及子路径 | 行为 |
| --- | --- |
| GET history | 返回生效时间线及草稿修订 |
| PATCH draft | 传方案、当前 revision 和 draft_revision，首次草稿为 0。保存不改变下发 |
| POST diff | 传完整候选方案、历史 version 或空对象读取草稿。返回语义差异、冲突、源版本、校验摘要、解析结果及屏蔽地址和凭据的真实客户端配置 |
| POST simulate-match | 传 target 和可选候选方案。对编译器产出的有序规则、实际材料和默认选择链进行匹配。仅输入域名或地址时没有协议及端口上下文，不触发 UDP 专用守卫，不发起外部查询 |
| POST publish、rollback | 传当前 revision、draft_revision、diff 返回的 digest、versions、groupProof 和 confirmed。回滚另外传历史 version。重新核对来源与成员后生成递增修订，通知关联订阅。旧版引用无效时拒绝发布 |

订阅拉取和签名子资源都会核对授权及生效版本。草稿与历史不能签发访问凭据。单纯迁移成员时，如果同一份已购服务与它的方案范围一起移动，服务端记录原购买版本和本次迁移版本的对应关系，仅适用于同一订阅、链接和方案。再次手工编辑或发布会中断该对应关系。

模拟使用编译时记录的层级和规则标识。释放数据库快照后在阻塞线程执行匹配，同一次判定最多编译 256 个不同的域名正则表达式，超过预算返回 HTTP 429。返回前重新检查权限、源版本和节点集合。

## 订阅与交付

API-10 在 `POST /api/subscriptions` 创建或在 `PATCH /api/subscriptions/{sub_id}` 编辑。字段包括 display_name、remark、owner_kind（self 或 mtcloud）、customer_id、node_group_ids、explicit_node_ids、excluded_node_ids、delivery_mode（routing 或 nodes_only）、routing_plan_id、quota_bytes、reset_period_days、expires_at。单位采用十进制 GB、TB，按天重置，日期选择器使用本地日期结束时间。0 表示不限或不重置。options 提供授权范围内的客户及套餐。

API-11 在 `POST /api/subscriptions/preview-coverage` 传节点来源、排除项和可选方案。结果包含去重总数、在线数、地区分布、各节点池的 covered、fallback 或 empty 状态及建议补选分组。实际下发仍会核验可用节点、有效期、用量和服务状态。

API-12 的列表与详情包含归属、套餐关联、配额进度和覆盖告警。详情提供 nodes_readiness 及原因。POST resync 仅移除本订阅在指定节点上的凭据证明，不清空共享确认时间。按订阅和节点组合在 30 秒内去重，响应包含 deduplicated 和 cooldown_seconds。DELETE 需在 confirm 传入显示名，撤销访问并保留计费与审计记录。

- GET delivery 默认只返回遮罩。明确设置 reveal=true 才签发所选模式及格式的链接。客户端仅在内存保留，离开页面或超时即清除。本机 SVG 二维码不访问外部服务。
- POST test-delivery 走与实际下载相同的授权和渲染路径，返回状态、格式、耗时、长度、实际节点数 node_count 和规则数 rule_count。分流模式统计客户端路由行（含兜底），仅节点模式的分流规则数为零。GET preview-config 在渲染前替换地址、凭据和子资源链接。
- POST rotate-link 会使两种模式的原链接失效。客户中心购买的服务由客户掌握访问凭据，工作台只提供关联和状态，不替客户签发或轮换。对代理和接入日志应关闭敏感下载路径记录。

## 回归入口

在一次性数据库中运行 `tests/db_upgrade.py` 并传入上一版自动引导二进制及 `--automatic`，可复核迁移前缀与旧身份、链接、报告。启用商业域并同步原始上游后，运行 `tests/routing_ux.py` 和 `tests/browser-routing-ux.mjs`。商业履约专项可通过 `python3 tests/service_ci.py service_groups` 验证。所有用例只使用隔离的合成数据。

增量回归分别使用两个独立导出的旧二进制。原始自动引导版传 `--automatic`，已有分组和服务迁移的上一交付版传 `--prior-workspace`。同步真实来源后运行 `tests/routing_increment.py`，另在一次性商业履约环境运行 `python3 tests/service_ci.py service_routing_increment` 和 `tests/browser-service-rebind.mjs`。后者使用已初始化的隔离支付环境与测试邮箱。
