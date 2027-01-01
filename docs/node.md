# 外部节点客户端构建与复核

Hub 的入口由 hub-api/src/controller/node.rs 定义。示例为 GET /api/server/config、GET /api/server/user、POST /api/server/report、GET /api/server/ws。没有版本前缀、别名、重定向或兼容代理。现成的 Xboard-Node 二进制面向其自己的上游端点，不能直接把地址改成 Hub。下面的构建仅适用于连接 Hub 的节点，继续连接上游的节点保留原版。

## 固定输入与产物

用 Go 1.26 以上与 Python 3，先从 [Xboard-Node 源码](https://github.com/cedar2025/Xboard-Node/tree/0a29338e1f102a462363ce3527417029f89bab28) 取得与 v1.13 对应的完整目录。核实上游来源、许可及依赖再构建。用新目录存放输出。脚本验证七个适配点的文件摘要，并以 go build -overlay 覆盖构建输入，无需改动源目录。仓库没有上游源码和二进制。复现本次 ARM64 实验可执行以下命令。

```sh
export GOOS=linux GOARCH=arm64
python3 deploy/build-node.py "$XBOARD_SOURCE" .local/node-build
```

输出为 .local/node-build/xboard-node，另有仅供本机构建复查的 overlay.json 与七个临时 Go 文件以及本地计量扩展的只读引用。节点部署配置使用本地受限文件，panel.url 设置为 Hub HTTPS 根地址，不带路径或尾斜杠。单节点使用 panel.node_id 和 panel.token；机器模式改用 machine.machine_id 和 machine.token。机器关联由 POST /machines 签发密钥及创建节点时的 machine 字段建立。独立密钥和查询参数不能写入访问日志。

- 构建时仅改变面板客户端的 11 处固定出站请求目标。WS 仍使用握手返回地址。测试中的隔离传输只转发字节，不修改 HTTP。
- 上游在机器模式移除最后一名用户时可能将空切片折叠为 nil，而服务层会忽略 nil。适配后区分缺少授权与明确空数组，后者停止监听。中心定期重发完整快照，重连不依赖旧增量。授权超过本地租期未刷新时失效，租期是本地轮询间隔的三倍，最短 15 秒。中断期间无法立即撤销，需结合风险配置本地间隔。
- 节点报告携带已应用的订阅编号与内核运行状态。专用 sing-box 适配层还在完成用户更新与撤旧断连后报告按订阅区分的凭据摘要，工作方式见[服务中心](service-center.md)。Hub 用其和预期授权集合比较，未确认或超过在线期限显示待同步。回执是节点的声明；端到端测试另用真实连接验证。接口不向一般管理员返回已应用编号集合。
- 有增量的报告先在本机持久化，收到有效入账确认后再移除。没有稳定事件编号的外部报告仍标为待核对。
- 角色、组和策略仍由 Hub 复核。POST /nodes/{node_id}/deploy-preview 和 POST /nodes/{node_id}/deploy 两个动作都要求 nodes 和 deploy。需先关联已接管服务，制品范围必须包含该实例。新受管节点在后续发布、独立业务探测与本节点通信完成前不进入订阅。外部手动接入的节点不授予软件更新权。

## 隔离复现

需要本机 Docker Unix 套接字、Python 3.12 slim 镜像、Linux ARM64 的 sing-box 1.14.12 程序和上述专用客户端。只在专有实验环境运行。测试创建独立的无外网 Docker 网络，使用文档专用地址的 HTTP 目标，节点自身的本机和私网访问拒绝规则保持生效。控制面与宿主测试 Hub 之间只传输本机回环 TCP。不要配置真实代理或外部目标。

```sh
export LAB_CONTEXT="${LAB_CONTEXT:-default}"
export XB_TEST_NETWORK="hub-lab-isolated-$(openssl rand -hex 4)"
docker --context "$LAB_CONTEXT" network create --internal --subnet 192.0.2.0/28 "$XB_TEST_NETWORK"
docker --context "$LAB_CONTEXT" run -d --network "$XB_TEST_NETWORK" --ip 192.0.2.4 --name "$XB_TEST_NETWORK-target" --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp python:3.12.11-slim-bookworm sh -c 'cd /tmp && echo hub-only >ok && exec python -m http.server 19912 --bind 192.0.2.4'
python3 -u tests/xboard.py .local/node-build/xboard-node "$SING_BOX_ARM64"
docker --context "$LAB_CONTEXT" stop "$XB_TEST_NETWORK-target"
```

本机测试 Hub 使用 127.0.0.1:19818。测试进程读取同库 BOOTSTRAP_KEY。主控配置 NODE_PUSH=2、NODE_PULL=2、NODE_SYNC=1。第一轮启用 NODE_WS=ws://127.0.0.1:19818/api/server/ws，第二轮取消 NODE_WS 再启动主控，重复同一测试。可通过 TEST_HUB 指向另一回环端口。观察首个 HTTP 请求成功，禁用、空列表重放、断连超期、重连空授权及移组后请求失败，重新授权后恢复。仅测试程序自行创建的账号、组和节点会被修改。

## 节点身份和授权收敛

单节点与机器各有独立身份。被禁用的节点不能查询配置或扣减用量。历史无所有者机器只允许管理员操作。机器成员变动通过完整集合收敛，合法机器无成员时得到空数组。轮换或撤销以新的鉴权结果为准，WS 下一同步周期清空旧授权并退出。生产需设定 NODE_SYNC、NODE_PULL 和本地节点离线租期，异地链路断开后不能假定旧进程立即停止监听。

受管节点先验证部署和健康，再报告内核状态。未就绪时不发用户授权，允许发送空用量及健康证明。不能把跨层联调拆项的结果当作一个真实节点的完整自动发布。已用真实客户端验证的部分、需单独准备的前提与操作见[验收记录](verification.md)。

## 首装检查与计量重放

- 仅对未就绪的受管节点下发回环监听提示。固定适配构建在 sing-box 内核中初始化只绑定 127.0.0.1 的检查入口，唯一出口为 block，不载入用户、定制出口或外部规则。Agent 核实程序摘要、服务和本地 TCP。已启用、登记后成功发布、实际内核回执三项同时满足才打开订阅。检查入口不参与已就绪节点的空授权逻辑，最后用户撤销后依然停监听。旧的未改造客户端不能直接使用此路径。
- 为每次独立安装设置绝对路径 HUB_REPORT_DIR，权限 0700，进程独占。未设置时使用操作系统配置目录下 server-hub/reports。容器必须挂载持久私有卷。分区绑定 Hub 地址、机器和节点编号。不得把旧队列复制到重新分配编号的另一环境。工作目录不得由文件管理界面读写。
- deploy/node-journal.go 与 deploy/node-report.go 按不可变事件 ID、采集秒和计量增量写 0600 文件，落盘后才传送。只在 Hub 返回已提交报告编号后移除该条并同步目录。进程重启和丢回复后复用原始负载，新增用量另起事件。网络和服务异常即时共尝试 3 次，中间等 1 秒和 2 秒，其后由周期性上报继续排空，每轮最多 16 个。单分区上限 512 个事件，目录上限 4096 个文件，空间不足时回压并要求上游保留未持久化的内存计数。未交给持久队列前断电仍可能丢失内存增量。异常包不得直接删除，先核对事件和数据库。
- 上述命令还校验固定 sing-box 配置文件摘要。另执行 `python3 deploy/build-node.py "$XBOARD_SOURCE" .local/panel-test --with-test` 在本机架构编译测试客户端，再用 `python3 tests/node_spool.py .local/panel-test/panel-test`。本机受限 Hub 与回环接收器连续丢 6 次提交后的确认，3 个独立客户端进程留下两笔等额增量、合计 666 字节，重置后剩 333 字节。用 `python3 tests/managed_node.py .local/node-build/xboard-node` 在仅回环的 Linux ARM64 容器内验证同一节点二进制从安装到故障回滚。测试只替换进程管理器，不安装系统单元。

## 计量异常处理

每个节点在私有目录使用单独的租约。短文件锁只保护本机发布、领取和确认。单个网络请求最长 10 秒，失联租约在最后一次刷新 45 秒后可换代。新进程恢复完整临时包，把不完整的包标成 partial。触发容量限制时，仍可继续排空旧包，未落盘的新计数退回内存计数器。进程在首次可靠落盘之前中断仍有损失风险。

| 观测结果 | 处理 |
| --- | --- |
| 200 且 JSON 含正 report | 删除对应待确认包，目录同步。未确认时按原 ID 和原字节重放 |
| 403 usage_unbound、400 invalid_usage、409 event_conflict | 原位改名增加 .unbound、.invalid 或 .conflict 后缀。下一包继续处理 |
| 损坏、非规范或截断 | .corrupt 或 .partial，日志只给出类别及文件名摘要 |
| 401、未注明业务原因的 403、其他未识别的 400 或 409 | 保持待确认，检查凭据、节点状态、协议和授权。没有可靠的永久拒绝依据时不得擅自销账 |
| 429、400 future_usage | 按 Retry-After 等待，或保留至时钟恢复。服务器故障、确认损坏或丢失均保留原事件 |

持久目录总量包含隔离证据。接近 512 个分区文件或 4096 个目录项时要及时核查，目录另需一个领取槽。先暂停对应采集进程并备份受限目录，核对 Hub 受限报告记录、事件号、节点和源时间。只有原绑定恢复且核对一致，才可把原包移回同一分区的原名。不能重写事件号、改报其他节点或拆分后重复报送。冲突、混合授权包和损坏数据需人工对账，不会自动补造数据。需要补录时保留原始证据和审批记录。

在同一隔离实验库执行 `python3 tests/node_rejection.py .local/panel-test/panel-test` 与 `.local/panel-test/panel-test -test.run TestUsageProtocol`。另用 `python3 tests/managed_node.py .local/node-build/xboard-node` 验证受管部署。LAB_LINUX_ARCH 选择 aarch64 或 x86_64，默认 aarch64，需预先准备匹配的 Agent、节点和测试镜像。
