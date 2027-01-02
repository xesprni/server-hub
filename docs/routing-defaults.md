# 默认分流与独立上游

## 首次使用

首次引导空库会登记 20 个已启用的全局来源和 3 份已启用的 `default` 方案。引导和 `migrate` 不联网，初始目录只有 90 个引用，来源显示 `registered`，方案显示 `pending`。未同步的引用不能作为空列表签发。

1. 按[部署说明](routing.md)设置持久化的 `ROUTING_SIGNING_KEY` 和本实例的 `ROUTING_PUBLIC_ORIGIN`。生产使用 HTTPS。客户端必须能访问该来源。两份合并配置还需要同业务组、至少含一个可用节点的授权订阅。
2. 在「代理与分流」打开任一主方案，点击「同步所需来源」，也可在「上游管理」逐源同步。同步成功后 Mihomo、Shadowrocket 和独立广告模块均为 `ready`。无需另设材料授权、导入模板或逐项改绑。若只使用广告模块，同步 V2Fly 即可。
3. 选择「生成下发链接」，为主方案选择有权使用的订阅，预览后确认签发。订阅仅绑定这次签发的链接。显式绑定固定订阅的方案仍限定原订阅。广告模块无需订阅，是否安装由用户决定。每次取主文档和子资源都会重新校验持有人与权限。

`ready` 表示材料和方案可用，不能代替节点授权。空的区域筛选、停用的来源、缺失的输入和上游限流需分别核对。默认不定时同步。可单独调整来源、更新频率、版本、名称和启停状态。同步失败保留上次有效版本，绝不转向其他仓库。版本变化后请刷新主配置以取得新签名。

## 默认材料

[原始清单](../shared/src/routing/origins.json)和[网络选择](../shared/src/routing/networks.json)是完整登记依据。固定提交会保持可重现，更新时可预览并选择新提交。RouteViews 是实时观测，按响应 SHA-256 和 UTC 快照日期记录。授权与分发义务见[第三方说明](../THIRD_PARTY_NOTICES.md)。

| 独立来源 | 作用 | 许可 |
| --- | --- | --- |
| [V2Fly data](https://github.com/v2fly/domain-list-community/tree/2bf8665122405d576138a21d3c7d98858850b3ef/data) | 1,563 份原始文件、1,843 条包含关系，展开属性过滤与本地配方 | [MIT](../LICENSES/V2Fly-MIT.txt) |
| [felixonmars accelerated-domains.china.conf](https://github.com/felixonmars/dnsmasq-china-list/blob/1353593db277f38fc4fad54ead95b9671183c342/accelerated-domains.china.conf) | 取 server 域名后缀，与 V2Fly `cn` 按首次出现去重，路由与 DNS 都排除 `browserleaks.com` | [WTFPL 2](../LICENSES/DnsmasqChina-WTFPL-2.0.txt) |
| [gaoyifan china46.txt](https://github.com/gaoyifan/china-operator-ip/blob/a8497dd662262e7e7ebf4865da8f67d1bab5eb44/china46.txt) | 中国运营商 IPv4 和 IPv6 BGP 前缀。`ip-cn` 保留解析 | [MIT](../LICENSES/Gaoyifan-MIT.txt) |
| [University of Oregon RouteViews](https://api.routeviews.org/docs/#asn) | 17 个独立的源 AS 观测。每项单独取回、校验与发布版本 | [CC BY 4.0 与服务条款](https://www.routeviews.org/routeviews/licenses/) |

每个 AS 默认使用 `https://api.routeviews.org/guest/asn/<十进制编号>`。设置可选的 Hub 专用密钥时，实际请求路径为 `/asn/<十进制编号>`。下发归属链接保留对应的公开访客资源。配额、共享范围和密钥要求见[部署说明](routing.md#routeviews-出站配额)。编号经 [IANA 的 RDAP 分配表](https://data.iana.org/rdap/asn.json)指向的注册机构核对。链接仅供复核，运行时不查询注册记录。

| 使用位置 | 注册记录 |
| --- | --- |
| ip-telegram | [62041](https://rdap.db.ripe.net/autnum/62041)、[62014](https://rdap.db.ripe.net/autnum/62014)、[59930](https://rdap.db.ripe.net/autnum/59930)、[44907](https://rdap.db.ripe.net/autnum/44907)、[211157](https://rdap.db.ripe.net/autnum/211157) |
| ip-facebook | [32934](https://rdap.arin.net/registry/autnum/32934)、[63293](https://rdap.arin.net/registry/autnum/63293)、[54115](https://rdap.arin.net/registry/autnum/54115) |
| ip-twitter | [13414](https://rdap.arin.net/registry/autnum/13414)、[35995](https://rdap.arin.net/registry/autnum/35995) |
| ip-google | [15169](https://rdap.arin.net/registry/autnum/15169)、[396982](https://rdap.arin.net/registry/autnum/396982)、[19527](https://rdap.arin.net/registry/autnum/19527)、[36040](https://rdap.arin.net/registry/autnum/36040)、[36384](https://rdap.arin.net/registry/autnum/36384)、[36492](https://rdap.arin.net/registry/autnum/36492) |
| Claude 与 AI 的内联 IP 条件 | [399358](https://rdap.arin.net/registry/autnum/399358) |

一个 AS 只登记一次。合并其等价前缀，再按绑定顺序合并各来源并去重。空观测、非法网段或超出预算会报错。观测依赖 BGP 对等网络，可能漏掉其他 ASN、未观测路由、CDN 或新增地址，也可能匹配同网络的无关服务，包括共用的云主机。它不表示 IP 归属、用户地域或完整的服务地址清单。直连与代理范围均可能变化。

### 中国运营商数据的间接来源

固定的 [china46.txt 发布提交](https://github.com/gaoyifan/china-operator-ip/commit/a8497dd662262e7e7ebf4865da8f67d1bab5eb44)与[同日构建任务](https://github.com/gaoyifan/china-operator-ip/actions/runs/53124265282)的上传步骤对应。此次构建的 [justfile](https://github.com/gaoyifan/china-operator-ip/blob/0b3040f232618790058cfe2df3094768cd8d2dbe/justfile)使用 RIPE NCC RIS 的 rrc00、rrc12、rrc21、RouteViews 的 route-views6，以及 [Potaroo AS 名录](https://bgp.potaroo.net/cidr/autnums.html)中的 AS 与国家分类。[china 配置](https://github.com/gaoyifan/china-operator-ip/blob/0b3040f232618790058cfe2df3094768cd8d2dbe/operators.yaml#L6-L22)不追加 china-rir 的注册前缀。Hub 只同步这一已发布的 MIT 文件。没有收录原始路由表、AS 名录或 RIR 数据库。上游根据当时可得的数据生成，无法由该提交还原每份中间材料的精确版本。

对外提供付费数据服务前，运营方须自行满足 [RIS 商业条件](https://www.ripe.net/analyse/internet-measurements/routing-information-service-ris/commercial-use/)及 [RouteViews 条款](https://www.routeviews.org/routeviews/licenses/)，接受适用条款并核对网站主标识使用要求。来源说明和界面署名不代表已取得运营或营销许可。保留[第三方声明](../THIRD_PARTY_NOTICES.md)和适用署名。

## 输出与覆盖差异

- 保留[参考编排](https://github.com/leon4z/proxy-routing/tree/39d161de7ca51d135799323d728e30f157c10193)的组名、类型、成员和顺序、筛选、测速、优先匹配、QUIC 分支、最终出口和七个精确例外。它只用于归属和离线比较。配置、构建、启动与同步均不读取参考仓库。所有规则提供方由本实例签名提供。
- [Mihomo 的动态集合](routing-groups.md#客户端包含全部节点)在「全部节点」「其他地区」移除参考模板中的静态首项 REJECT。无人为选择时，固定的 REJECT 会抢在可用节点之前生效。现在只有筛选结果为空才由客户端拒绝。旧库中仅对原始、未经编辑且组定义完全一致的默认 Mihomo 初始记录做内存兼容，不改写数据库、台账或其他已保存方案。改过的旧方案如有意保留固定拒绝项会继续优先拒绝，可在组编辑器自行核对。
- [Mihomo 按首个可用规则匹配](https://wiki.metacubex.one/en/config/rules/)。参考模板将八条 UDP 拒绝写在同条件的常规出口之后，Hub 将各自的拒绝提前一位。七个精确主机为 `mask.icloud.com`、`mask-h2.icloud.com`、`mask-api.icloud.com`、`apple-relay.cloudflare.com`、`apple-relay.fastly-edge.com`、`cp4.cloudflare.com` 和 `apple-relay.apple.com`。它们的 TCP 仍走 Apple。`browserleaks.com` 及其子域的 TCP 仍走默认代理，UDP 443 在更早的 QUIC 分支拒绝。先前的 STUN、UDP 3478、七个精确例外和广告规则保持原位。Shadowrocket 顺序保持不变。
- [本地配方](../shared/src/routing/recipes.json)处理 26 个服务与 4 个聚合定义、18 项子集选择和本地增补。固定 V2Fly 版本生成 1,441 个服务、141 个聚合、1,624 条有序引用、4 个分流变体及 33 个站点投影。`steam@cn` 在 `data/steam` 现有行中额外标记 `steamserver.net` 与 `steamusercontent.com`。`dns-site-private` 取 private 投影。`ip-private` 采用 [IANA 特殊用途地址](https://www.iana.org/help/licensing-terms)的 28 条本地选择。
- `site-microsoft` 与 `site-geolocation-!cn` 直接使用 V2Fly 的同名分类。`site-cn` 及 `dns-site-cn` 使用上表的并集。它们不含原先的外部覆盖、混合域名和代理增补。`ip-cn` 的时间与分类方法、四份服务网络观测与既有 IP 分类库也有差异。即使路由顺序相同，具体匹配结果也会变化。
- Mihomo 有 19 个[策略组](routing-groups.md)，79 个提供方由 48 个有序主集合、2 个 DNS 集合和 29 个附加集合构成。DNS 仅保留域名与后缀。Shadowrocket 主方案有 24 组、47 份唯一列表，另有独立广告模块及其 1 份列表。主配置和模块分别使用 `FINAL` 与带例外条件的拒绝规则。正则按已验证的有限展开、后缀覆盖、特定通配符替换或末组同出口处理，部分通配符会扩大匹配。未识别的非末组表达式阻止下发。
- 对四份服务网络与私有网络，[Mihomo](https://wiki.metacubex.one/en/config/rules/) 在 `RULE-SET` 标记 `no-resolve`，Shadowrocket 在列表的 `IP-CIDR` 与 `IP6-CIDR` 行标记。`ip-cn` 两端均允许解析。两个原 AS399358 条件在原优先级位置按当次观测展开，保留已有静态地址和 `no-resolve`。若有 N 个前缀，两端主规则分别为 100 + 2N 与 91 + 2N 条。默认配置无需客户端 ASN 数据库。测速、代理节点和 DNS 请求仍按客户端配置执行。

## 自定义与升级

- 提供方可改绑主文件、追加独立输入、上移或移除，来源 ID、物理路径与可选摘要共同确定材料。勾选内联 IP 仅接受 CIDR，地址在对应集合后按相同出口匹配。编辑后检查预览和版本差异。来源仍被引用时须先解除引用再删除。
- 旧库与手工输入按文件核验。`ROUTING_LOCAL_INPUTS` 用于明确允许的本地取得，`ROUTING_DISTRIBUTABLE_INPUTS` 单独核对下发。仅填写已取得相应权限的 `仓库@完整提交/物理路径`，多项以逗号分隔。受限目录不整包读取、不调度，DNS 视图在登记根与相对路径之间另加 `dns/`。未知混合材料拒绝使用。系统不自动销毁旧快照，无法满足留存或清除条件时请勿启用。
- V2Fly 多文件版本缺少已引用的物理文件，或该文件展开为空时，不激活该版本。上次有效版本保留，可检查来源错误和历史、修复材料后重新同步，或主动回滚至可用版本。未同步的登记版本不能用来回滚。来源停用后，用户仍可单独停用关联方案，操作只更新启用状态与修订号，重新启用仍须完整复核。
- 两个后端在同一引导事务、advisory lock 和路由表写锁内检查 `routing_sources`、`routing_versions`、`routing_files`、`routing_history`、`routing_plans`、`routing_links`。任一表有数据就保留并记 `preserved`，全空才安装并记 `installed`。运行账号不能改台账。异常回滚后可重试。曾经记账的库不会重装、补源、变更授权或恢复已删除内容。旧配置需要管理员自行审阅和改绑。

## 复验

- 构建两个 debug 后端后运行 `python3 tests/routing_seed.py`。使用启用 `lab` 的 Hub 和 PyYAML 可运行 `python3 tests/routing_revision.py` 复验合成输入与旧记录权限。
- 编译带 `lab` 特性的 debug Hub 后运行 `python3 tests/routing_observations.py`，用隔离的两个进程和不打开套接字的合成上游验证密钥处理、全库节流及故障恢复。
- 以 `ROUTING_COMMUNITY` 指向固定 V2Fly 树，以 `ROUTING_AUDIT_INPUTS` 指向按来源和路径保存的单文件目录，运行 `cargo test -p hub-api --lib -- --ignored`。
- 使用普通 Hub、Portal、PyYAML、一次性 PostgreSQL 18 和离线参考配置，在 `ROUTING_RUN_LIVE=1` 下运行 `python3 tests/routing_upstream.py "$REFERENCE"`。目录放入原版 `Proxy-Routing.yaml`、`Proxy-Routing.conf` 和 `Ad-Blocking.sgmodule`。只读校验摘要，不跟随其中链接。设置 `ROUTING_BROWSER=1` 加跑 Playwright 和 Chrome。先为两前端安装构建依赖，通过 PATH 或 LAB_WRANGLER 指定 Wrangler。浏览器用生产构建、实际 edge.js 和 wrangler.toml 的本地 Worker 与 ASSETS 绑定。请遵守上游配额并等待服务器给出的重试时间。
- 可将 ROUTING_KERNELS 指向含官方 [Mihomo v1.19.36](https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.36) 和 [sing-box 1.14.12](https://github.com/SagerNet/sing-box/releases/tag/v1.14.12) Linux 压缩包的目录，另备本地 python:3.12.11-slim-bookworm 镜像。文件名与 SHA-256 见 `tests/routing_kernel.py`。测试在无外网、无挂载的新容器内重放签名配置，按实际节点的独立回环响应核验整条选择链。测试用客户端和代理程序不随产品发布。
