# 方案策略组

[默认分流方案](routing-defaults.md)可直接在签发时为各链接选择授权订阅。若需引用固定节点，可先编辑方案并绑定指定订阅。保留组内置出口、客户端包含与筛选表达式和嵌套顺序。停用或删除组之前先改绑引用。选择组接受两个客户端的 REJECT、Mihomo 的 PASS 和 Shadowrocket 的 PROXY。

「分流规则 → 方案」内切换「来源组合与规则」和「策略组」。业务组决定权限范围，规则集提供匹配条件，策略组组织代理出口。旧方案未启用独立策略组时继续使用原模式。启用时检查建议副本并明确绑定订阅。这个操作改变本方案的编排方式。恢复模板也需确认，未保存的修改只存在于当前编辑页。服务端没有独立草稿库。

## 成员与规则

每组在当前方案内有唯一、稳定的 ID，显示名由用户管理。组名采用 1–64 字符的文字、数字、空格、点、连字符、中点或下划线，不可与保留出口、其他组或导出的节点同名。编辑组名会更新引用处的显示名和生成的配置，不改变组 ID。删除前先改绑所有规则、终结、定义和父组引用。最多 64 组、8 层、1024 个成员块。服务端同时限制筛选工作量和解析出的成员总量。

按当前订阅、业务组、授权及可用状态选出候选节点。成员可手动选择，或添加动态筛选、子组、内置出口。使用上下按钮或 Alt + 方向键调序。动态块在当前位置展开，后续重复项去重，子组保留为引用。名称关键词与受限正则均不区分大小写，地区根据节点名推断。包含任一条件后排除任一匹配，包含留空时以当前已授权集合起步。每列表最多 16 项，每项最多 128 字符。可按编号、名称正序或名称倒序排列，同名按编号升序。单个筛选无结果只提示，最终空组、失效静态节点、无订阅授权、环路、悬空引用均阻止生效。

### 客户端包含全部节点

Mihomo 的 `include-all` 先保留方案显式指定的静态成员，再按导出全名（节点名、连字符和编号）的字典序追加匹配节点。服务器预览按同样的规则显示动态部分。普通服务端筛选仍按编辑器选择的顺序展开。自定义成员的先后次序、刻意设置的拒绝出口和客户端已保存的有效选择保持不变。

首次导入默认配置时，「默认代理」经「全部节点」选中真实节点。「其他地区」只在排除六区后没有候选时拒绝连接。Mihomo [解析器](https://github.com/MetaCubeX/mihomo/blob/v1.19.36/adapter/outboundgroup/parser.go#L74-L119)与[空组处理](https://github.com/MetaCubeX/mihomo/blob/v1.19.36/adapter/outboundgroup/groupbase.go#L193-L229)支持 `empty-fallback`。保留该字段的 REJECT，防止空组落到 [COMPATIBLE 的直连实现](https://github.com/MetaCubeX/mihomo/blob/v1.19.36/adapter/outbound/direct.go#L113-L121)。[选择器](https://github.com/MetaCubeX/mihomo/blob/v1.19.36/adapter/outboundgroup/selector.go#L103-L138)在没有指定或已存选择时取首项，配置不再重复写入 `default-selected`。完全没有可用订阅节点时，禁止签发或下载合并配置。

## 客户端能力

| 类型 | Mihomo | Shadowrocket |
| --- | --- | --- |
| select | 手动选择，允许 DIRECT、REJECT、PASS 和子组 | 手动选择，允许 DIRECT、REJECT、PROXY 和子组 |
| url-test | 自动择优，允许子组及毫秒容差 | 自动择优，仅节点；组容差单位未核准，拒绝传入 |
| fallback | 按序回退，允许子组 | 按序回退，仅节点 |
| load-balance | 允许子组，固定 consistent-hashing | 仅节点，依客户端同域名保持机制 |

手动组不接受测速配置。自动组的独立设置优先，留空继承方案默认，方案留空使用服务端默认。公开 HTTPS 网址至多 512 字节，使用域名，无用户信息、片段或配置分隔符。仅写入客户端，Hub 不解析测速主机地址或发送探测。intervalSeconds 为 30–86400 秒，默认 600。timeoutMs 为 1000–60000 毫秒且短于间隔，默认 5000。Mihomo 导出毫秒，Shadowrocket 界面与配置用整秒。2500 毫秒等不能精确转换的值会阻断，继承值同样校验。Mihomo 自动择优使用 toleranceMs，0–10000 毫秒，默认 50。Shadowrocket 不继承该值。

参考 [Mihomo 通用字段](https://wiki.metacubex.one/config/proxy-groups/)、[手动选择](https://wiki.metacubex.one/config/proxy-groups/select/)、[自动择优](https://wiki.metacubex.one/config/proxy-groups/url-test/)、[回退](https://wiki.metacubex.one/config/proxy-groups/fallback/)和[负载均衡](https://wiki.metacubex.one/config/proxy-groups/load-balance/)。Shadowrocket 的[社区参数表](https://doc.repcz.link/shadowrocket/advance/)和[社区手册](https://github.com/LOWERTOP/Shadowrocket/wiki)用于配置解析核对，未进行 iOS 真机导入。自动父组嵌套尚未纳入本产品验证范围。数值范围是本产品限制。

## 接口与重验

- 仍用 /routing/plans 创建和更新。spec.proxyGroups 包含 id、name、type、members、probe。spec.groupDefaults 放测速默认值，spec.groupSubscription 绑定订阅。成员 kind 分为 node、filter、group、builtin，分别使用 nodeId、筛选条件、groupId 和 value。筛选项包含 field、mode、include、exclude、sort。规则 target 和 terminal 存稳定 ID。旧 targets 映射与自定义组不能同时使用。
- GET /routing/definitions?client=mihomo 或 shadowrocket 返回能力。GET /routing/eligible?group=业务组&subscription=订阅编号 仅向有权限的账号提供 id、name 和推断地区。读取未获订阅授权的定义时隐藏实际节点和命中。除尚未绑定、只使用客户端选择器的发布方案外，自定义组必须通过订阅校验才能保存。写入者还要具备 routing 权限。
- POST /routing/preview 根据 spec 或已保存的 plan ID 计算整案 health。未决冲突 unresolved、组内错误 groupErrors、格式限制 blocking、排除 excluded、待确认 pendingReview 分别计数。structureValid 只是组结构诊断。实际可写还要核对 valid、当前内容、启停、订阅、权限、修订和目标格式。groupResolution 显示顺序、命中和重复数量，groupPreview 显示客户端组片段。仅规则下发不写节点、出口组、测速和凭据。GET /subscribe/{token} 保持独立。
- 校验后提交当前 versions、groupProof，编辑传 revision。受限改动按[分流说明](routing.md)明确重审。自定义组或受限方案签发、轮换或启用时使用刚获得的 deliveryProof 作为 review，组方案还传 groupProof。预览需传入真实链接名称及 expires，轮换与启用另带 linkId 和 linkRevision。签发对象或成员改变后重新预览。旧修订被拒时刷新，429 表示繁忙，503 表示暂不可用。
- 每次下载都重新解析当前授权。无排除的动态组可随可用成员更新，旧依赖在成员变化后失效，需刷新主文件。已确认排除或替代的方案与当时有效成员绑定，变化后需显式重审。上游更新与回滚不改写组定义。

## 浏览器历史和未保存编辑

同一方案内切换视图保留编辑，校验通过后仍需保存。跨方案后退或前进时，地址栏可能已显示目标地址。确认框中的「继续编辑」或 Esc 会恢复原地址，选择「放弃更改并切换」才会采用目标视图。切换前不会把本地编辑存入历史记录。刷新和关闭页面时的离开提示由浏览器决定，宿主强制重载可能丢失未保存的内容。退出和撤权时会清除编辑状态。

在仅回环的测试实例用 TEST_HUB 和 CONSOLE_ORIGIN 指定服务与控制台，TEST_ROUTING_WRITER 通过进程环境传入合成写手的临时密钥。准备两个已启用、可校验通过的自定义组方案，再运行 `node tests/browser-routing.mjs`。该检查使用 Playwright 和 Chrome，验证后退、前进、取消、焦点与丢弃全过程只加载一次文档，没有写入或签发。

在无真实数据的隔离实例运行 tests/routing_groups.py。TEST_SERVICE 指向可用原生服务路径。可选 TEST_PAIR 指向两来源均恰有相同两条条件的集合，额外验证两项冲突与一项环路并存时仍拒绝写入。
