# 轻量只读采集器

本目录是独立、可选的 Go 标准库客户端。适用于有 Linux procfs 的 OpenWrt、NAS 和普通 Linux，以及支持 Windows PowerShell、CIM 和 Get-NetAdapterStatistics 的 Windows。只在安装时请求 Hub 注册，仅申请 monitor 能力。注册后丢弃运维凭据，常驻程序仅向 Worker 的 /sample 发送主机读数，不轮询任务、不接收目标、不执行远程指令。原 Rust Agent 继续承担完整运维与主动探测。该采集器不更新运维心跳，请以监控总览的上报状态判断在线。

在本目录用 Go 1.23 或更高版本构建。Linux 示例按设备更换 GOARCH，32 位 ARM 还需根据硬件指定 GOARM，MIPS 可指定 GOMIPS=softfloat。按可用 RAM、系统内核和 TLS 根证书选择合适的二进制和 Go 工具链。例子使用 POSIX 构建机。

```sh
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags='-s -w' -o hub-reader.exe .
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags='-s -w' -o hub-reader .
CGO_ENABLED=0 GOOS=linux GOARCH=mipsle GOMIPS=softfloat go build -trimpath -ldflags='-s -w' -o hub-reader-mipsle .
```

1. 建立专用普通账号与仅该账号可读写的目录。Linux 用目录 0700 和文件 0600，Windows 用 NTFS ACL 禁止其他用户读取。不要把配置或凭据放进公开共享目录。
2. 在目录内创建 reader.json。填写两个精确 HTTPS 来源、计量网卡白名单和挂载点。仅回环地址允许 HTTP。OpenWrt 可用实际 WAN 接口，NAS 按挂载卷填写，Windows 用网卡名称和盘符，例如 Ethernet 与 C:。避免同时计入桥和成员。

```json
{"Hub":"https://hub.invalid","Monitor":"https://monitor.invalid","Interfaces":["eth0"],"Disk":"/"}
```

3. 在主机管理接入新主机，把一次性注册码保存到相同目录的 enrollment 文件，不通过命令行传密钥。执行 `hub-reader 配置目录 register`，成功后保护新生成的 identity.json 并移除已失效的 enrollment。Windows 使用 hub-reader.exe。若身份文件丢失，先在控制台撤销旧身份再重新接入。
4. 等待配置同步后执行 `hub-reader 配置目录 once` 做单次验证，或运行 `hub-reader 配置目录 run` 持续上报。由本机任务计划、procd 或 NAS 服务管理器按需托管，失败后由服务管理器重启。以 Worker 返回间隔为准，最短 5 秒，失败后等 60 秒。撤销监控授权后 Worker 会拒绝样本，应停止本地进程。
5. CPU、内存、指定磁盘、运行时间和网络增量为主要指标。Linux 可额外提供交换分区和负载，Windows 可提供进程数。未实现独立 GPU、磁盘 I/O、TCP 连接数和本地探测。计数回退不累计，进程重启或网络失败期间可能少计。读取内核或网卡失败不发送模拟读数。Linux 上可在独立测试环境用 `go test -tags fixture ./...` 验证本机 procfs、注册与回环发送及 Windows 样本投影。
