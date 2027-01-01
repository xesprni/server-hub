# 收款与履约

[交易接口](../portal-api/contracts/README.md)和[迁移顺序](portal.md)适用于同一个专用 PostgreSQL 库。网关、管理台、客户页面均不得采集真实卡号或安全码。

## 启动与隔离

- 默认关闭真实收款。门户和内网 Hub 分别用各自运行身份。开启 portal 配置会启动客户入口和独立的 hub-api fulfill。启用 payments 配置才启动 portal-api hook 和 portal-api settle。后两者在未明确设置 ALLOW_LIVE_PAYMENTS=1 时拒绝正式模式启动。真实支付还须在门户、管理台显式允许，并启用对应商户版本。
- HOOK_URL 是独立验签服务的 HTTPS 根地址。只向渠道暴露指定的 POST 回调，入口不得改写正文或丢弃签名头。网关请求只走固定提供商 HTTPS 主机，禁止跟随重定向。PORTAL_ORIGIN 只用于客户页面和 Stripe 回跳。回跳进入原订单状态页。
- PAYMENT_KEYS 和 HOOK_KEYS 分别保存商户 API 与验签的独立密钥环。每个密钥环为从版本名到 32 字节随机值的小写十六进制表示的 JSON 对象。通过密钥管理器注入。Hub 使用 PAYMENT_KEY_ID 指定写入版本。验签进程只持有 HOOK_KEYS，结算进程只持有 PAYMENT_KEYS。公共进程不持有密钥环。AES-256-GCM 使用随机 nonce，关联数据包括版本、通道、环境、商户和用途。新增版本时先分发两个密钥环，切换写入版本，重新填写两类材料。保留旧版本直至原订单、延迟回调和退款全部核清。
- 商户通道按版本保存。更新后为对应的版本配置新回调，并保留旧版本的回调以处理在途订单。门户只列出当前启用的支付方式。管理员使用 commerce.global 配合通道读写授权。禁用与密钥变更要记录原因。密钥丢失时恢复对应备份，勿重置账本。
- 调试时编译 hub-api 的 lab 特性与 portal-api 的 sandbox 特性，设置 APP_ENV=development 和 P2_SANDBOX=1，仅绑定回环。调试门户来源和 HOOK_URL 必须是本机 HTTP 回环。禁止同时允许正式收款。沙箱下以本机生成的签名材料经独立 HTTP 监听器验签。模拟场景只能请求本人已有沙箱支付意图的状态变化，收款金额由已建订单和锁价快照确定。优化发布不编译模拟提供商。

## 支付策略与商户开通边界

PaymentProvider 统一校验渠道和金额分配。全余额路径在短事务内原子扣款。外部路径先落意图和冻结，再由带租约的 worker 发起网络请求。通知只唤醒查单。签名通过后仍须核对收款账户、环境、订单、实际金额、币种和唯一交易事实。未收到可信结果时保留核对状态，不用截图、浏览器地址、回跳参数或退款请求受理结果作为到账依据。

| 通道 | 外部能力、配置与限制 |
| --- | --- |
| Visa / Mastercard | 商户字段使用 Stripe Connect 账户标识。使用平台 API 凭据、该账户的端点签名密钥。按 [Checkout 创建协议](https://docs.stripe.com/api/checkout/sessions/create)使用支付模式在托管页面创建 PaymentIntent。按 [Webhook 验签](https://docs.stripe.com/webhooks)对时间戳和原始正文做 HMAC-SHA256 校验，容差 300 秒，限定正式环境、商户和会话事件。查 [PaymentIntent 与扣款](https://docs.stripe.com/api/payment_intents/retrieve)后才入账。关闭未完成会话采用[过期接口](https://docs.stripe.com/api/checkout/sessions/expire)。[退款请求](https://docs.stripe.com/api/refunds/create)按分摊后的原始支付意图发起并查单。开通国家、Connect 代理权限、卡组织资格与金额下限需商户实测。 |
| Crypto | 使用 Cryptomus 商户和支付 API 密钥，按[官方签名格式](https://doc.cryptomus.com/merchant-api/request-format)生成请求摘要，按[回调规则](https://doc.cryptomus.com/merchant-api/payments/webhook)移除签名字段并保持序列化顺序。仅接受配置内的资产与网络组合。[创建发票](https://doc.cryptomus.com/merchant-api/payments/creating-invoice)使用 900 秒有效期，禁止多次补差或金额容差。付款地址、整数原子量和精确比率来自报价，二维码由浏览器本地绘制。按[查单状态](https://doc.cryptomus.com/merchant-api/payments/payment-information)核对链、收款地址、交易、实际数量和终局状态。仅在全额且原始来源可核实时发起[退款](https://doc.cryptomus.com/merchant-api/payments/refund)。实际开放的网络、费用、确认策略与来源地址可退性须商户确认，不能核实则交复核。 |
| Wise | 商户使用数值 profile ID，配置收款 balance ID、受益人、收款信息和指引。API 令牌与 Base64 编码的 PKCS#1 DER 验签公钥分开存放。按[签名说明](https://docs.wise.com/guides/developer/webhooks/event-handling)验证 RSA-SHA256 原文签名。以[到账通知](https://docs.wise.com/guides/product/receive-money/incoming-transfer-notifications)中的 incoming_transfer_id 调用[到账查询](https://docs.wise.com/api-reference/incoming-transfer/getincomingtransfer)，核对 CREDITED、实际入账金额、币种、收款方与永久 Reference。人工审批必须由另一位有权主体完成。全额[原路退回](https://docs.wise.com/guides/product/receive-money/initiate-a-return)等待签名借记事件匹配，含手续费差额、缺失标识、需要特定退回原因或部分退回时交人工核实。账户产品、回调订阅与退回权限需实际开通。 |
| 账户余额 | 不创建外部支付，不允许用余额充值。仅对新购或原服务同套餐续费生效，冻结、扣款、退款、调账都需在数据库内形成平衡转账。 |

## 核对和故障恢复

订单、客户与钱包按交易用途持锁，独立的请求哈希按客户和操作防重。一个借贷对由同一条不可变记录表示。journal_lines 展开为两条相反分录，可按凭证编号核对净额为零。充值的确认资金只进入可用余额。组合支付在确认收款后一次性捕获冻结，取消、失败或超时以已确认终态释放。退款使用累计已退总额乘原余额占比后向下取整，再扣除历史已退余额，最后一笔补齐，外部退款未确认时保持保留状态。

Wise 未匹配流水仅对具有全域核销授权的人员开放。查清银行流水号、收款账户、Reference 和金额后，在待付订单录入凭证，由独立复核人决定。重复提交、转移已认领事实或自行复核被拒绝。渠道结果不明确时保持冻结或退款复核，先向供应商核实，切勿再次发起外部扣款、再次打款或以手工改表替代核对。

新购与续费在付款事务中写入交付任务。履约进程单独认领，复核冻结状态、组、分流版本和可用来源。订阅、映射、任务与审计在同一事务提交。分流映射预留为不可下载状态。续费只延长原服务，保留已用量、窗口和订阅标识。15 分钟告警后由运营人员核实原因并重试，无法交付时使用订单退款。全额退款阻止旧任务发货，已交付时排队撤销对应权益。新旧续费与退款互斥。

## 资金复核

在订单中心按「待复核」或「退款中」筛选。全域财务人员还需要订单读取和相应的 commerce.orders.propose、commerce.orders.approve 或 commerce.orders.reject 权限。每次操作填写原因和独立凭证编号，不要填写密钥、完整账号或银行卡资料。另一位复核人必须对照最新的网关流水和历史申请，到账、新异常或已变更的版本会使旧审批失效。拒绝申请只终止本次审批。

- 核实未收款后才可关单解冻。已记录异常款时，先向原支付方核实并处理退回，再登记退回流水。关单后新到账的交易单独列为异常，不自动入账或开通。Wise 到账凭证被驳回时，未过期的有效支付单恢复待付，过期单释放冻结。存在已收款证据时须先处理异常。
- 退款核对遇瞬时故障最长连续重试八次，等待确认超过一天转复核。重新查证保留原退款编号和外发记录。确认未退的申请可回退，恢复原订单并解冻充值保留款。核实已退后按原分摊冲正。存在银行借记时不得按未退撤回，核销差异须核实实际借记与客户到账，差额单独记入调整科目。存在冲突凭证时先联系银行厘清，不以单笔足额记录掩盖另一笔差异。
- [Wise 关联编号](https://docs.wise.com/guides/developer/headers/correlation-id)用于追踪。[发起退回](https://docs.wise.com/guides/product/receive-money/initiate-a-return)后等待签名借记。Wise 和数字货币未知结果只查证。[Stripe 幂等键](https://docs.stripe.com/api/idempotent_requests)仅在本次外发未满 23 小时且完整查证未见对应退款时允许重放，保留相同请求和键。旧版无回执请求按未知处理。
- 旧回调密钥疑似泄露时从 HOOK_KEYS 移除对应版本，同时为仍在使用该密钥版本的通道更换密钥，逐笔核实在途订单。财务命令幂等记录长期保留。购物车历史命令可按 created_at 分批归档，先确认客户端不再重放，只处理增删及数量变更命令。

## 回归

按仓库步骤完成构建后，执行 cargo build --locked -p hub-api --features lab、cargo build --locked -p portal-api --features sandbox 和 cargo build --locked --release -p portal-api --features sandbox。设置 LAB_CONTEXT 后运行 python3 tests/shop_ci.py。它自建独立空库、使用合成凭据、只发本机请求并回收该次资源。故障注入脚本只适用于其专用一次性库，禁止指向保留预览。

Playwright 另用带样本的隔离调试环境，沿用门户浏览器变量。通过 tests/shop_fixture.py 初始化本地通道，用 finance_roles 分别提供 MAKER、CHECKER 后运行 node tests/shop-browser.mjs 和 node tests/shop-matrix.mjs。只在测试数据里执行支付、调账或退款。真实商户开通、网络费、银行处理和外部部署不属于这些测试。
