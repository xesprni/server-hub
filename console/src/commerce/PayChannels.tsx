import { useState } from "react";
import {
  CreditCard,
  WalletCards,
  Landmark,
  Bitcoin,
  ChevronRight,
} from "lucide-react";
import { useAccess } from "../shell/Access";
import { txt } from "../locale";
import { Drawer, Save, Status } from "./Shared";
import { useList, useWrite } from "./useCommerce";
const methods = {
  stripe: { title: "Visa / Mastercard", Icon: CreditCard },
  crypto: { title: txt("数字货币", "Crypto"), Icon: Bitcoin },
  wise: { title: "Wise", Icon: Landmark },
  balance: { title: txt("账户余额", "Wallet"), Icon: WalletCards },
};
type Kind = keyof typeof methods;
type Channel = {
  id: string;
  kind: Kind;
  version: number;
  merchant: string;
  configured: boolean;
  enabled: boolean;
  environment: string;
  settings: {
    balance: string;
    beneficiary: string;
    account: string;
    instructions: string;
    pairs?: string[];
    poll_seconds?: number;
  };
};
const pairs = [
  "USDT:TRC20",
  "USDT:ERC20",
  "USDT:Arbitrum",
  "USDT:Polygon",
  "USDC:ERC20",
  "USDC:Polygon",
  "USDC:Arbitrum",
  "BTC:Bitcoin",
  "ETH:Ethereum",
];
function Edit({
  kind,
  channel,
  close,
  done,
}: {
  kind: Kind;
  channel?: Channel;
  close: () => void;
  done: () => void;
}) {
  const { can } = useAccess(),
    save = useWrite(done),
    internal = kind === "balance",
    s = channel?.settings;
  const [mode, set] = useState(
    channel?.environment ?? (internal ? "internal" : "live"),
  );
  const [merchant, identify] = useState(channel?.merchant ?? "");
  const [filled, mark] = useState<Record<string, boolean>>({});
  const replacing =
    !channel?.configured ||
    channel.environment !== mode ||
    channel.merchant !== merchant.trim() ||
    Object.values(filled).some(Boolean);
  const writable = can("commerce.channels.write") && can("commerce.global");
  return (
    <Drawer title={methods[kind].title} close={close}>
      <h3>
        {txt("通道配置", "Channel settings")} · {channel?.version ?? 0}
      </h3>
      {channel && !internal && (
        <small>
          {txt("回调路径", "Callback path")} · /webhooks/{channel.id}
        </small>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save.submit(e.currentTarget, "channels", (f) => {
            const get = (name: string) => String(f.get(name) ?? "").trim();
            const secret = get("credential"),
              verifier = kind === "crypto" ? secret : get("verifier");
            return {
              kind,
              enabled: f.has("enabled"),
              merchant: internal ? "wallet" : get("merchant"),
              environment: mode,
              expected: channel?.version ?? 0,
              settings: internal
                ? {}
                : {
                    poll_seconds: Number(get("poll_seconds")),
                    ...(kind === "crypto"
                      ? { pairs: f.getAll("pairs") }
                      : kind === "wise"
                        ? {
                            balance: get("balance"),
                            beneficiary: get("beneficiary"),
                            account: get("account"),
                            instructions: get("instructions"),
                          }
                        : {}),
                  },
              ...(secret || verifier ? { credential: secret, verifier } : {}),
            };
          });
        }}
      >
        <fieldset disabled={!writable}>
          <label className="commerce-check">
            <input
              name="enabled"
              type="checkbox"
              defaultChecked={channel?.enabled}
            />
            {txt("向新订单开放", "Accept new orders")}
          </label>
          {!internal && (
            <>
              <label>
                {txt("环境", "Environment")}
                <select
                  name="environment"
                  value={mode}
                  onChange={(e) => set(e.target.value)}
                >
                  <option value="live">{txt("正式商户", "Live")}</option>
                  <option value="sandbox">
                    {txt("本地模拟", "Local sandbox")}
                  </option>
                </select>
              </label>
              <label>
                {txt("商户标识", "Merchant ID")}
                <input
                  required
                  name="merchant"
                  value={merchant}
                  onChange={(e) => identify(e.target.value)}
                  maxLength={80}
                />
              </label>
              <label>
                {txt("查单间隔（秒）", "Poll interval (seconds)")}
                <input
                  type="number"
                  required
                  min={5}
                  max={600}
                  defaultValue={s?.poll_seconds ?? 30}
                  name="poll_seconds"
                />
              </label>
              {kind === "wise" && (
                <>
                  <label>
                    {txt("收款余额 ID", "Recipient balance ID")}
                    <input name="balance" required defaultValue={s?.balance} />
                  </label>
                  <label>
                    {txt("收款方", "Beneficiary")}
                    <input
                      name="beneficiary"
                      required
                      defaultValue={s?.beneficiary}
                    />
                  </label>
                  <label>
                    {txt("转账账号", "Receiving account")}
                    <input name="account" required defaultValue={s?.account} />
                  </label>
                  <label>
                    {txt("转账指引", "Instructions")}
                    <input
                      name="instructions"
                      required
                      defaultValue={s?.instructions}
                    />
                  </label>
                </>
              )}
              {kind === "crypto" && (
                <fieldset>
                  <legend>{txt("币种与网络", "Asset and network")}</legend>
                  {pairs.map((p) => (
                    <label className="commerce-check" key={p}>
                      <input
                        type="checkbox"
                        name="pairs"
                        value={p}
                        defaultChecked={s?.pairs?.includes(p)}
                      />
                      {p.replace(":", " · ")}
                    </label>
                  ))}
                </fieldset>
              )}
              <small>
                {channel?.configured
                  ? txt(
                      "凭据已加密，留空沿用现有版本。变更商户或环境须重新填写。",
                      "Credentials are encrypted. Leave blank to retain. Replace when changing environment or merchant.",
                    )
                  : txt(
                      "只写凭据，请勿输入银行卡信息。",
                      "Write-only credentials. Never enter card details.",
                    )}
              </small>
              {["credential", ...(kind === "crypto" ? [] : ["verifier"])].map(
                (key) => (
                  <label key={key}>
                    {key === "credential"
                      ? txt("商户访问密钥", "Merchant API credential")
                      : kind === "wise"
                        ? txt("回调验证公钥", "Callback public key")
                        : txt("回调签名密钥", "Webhook signing key")}
                    <input
                      type="password"
                      name={key}
                      autoComplete="new-password"
                      required={replacing}
                      minLength={16}
                      onChange={(e) =>
                        mark({ ...filled, [key]: !!e.target.value.trim() })
                      }
                      placeholder={channel?.configured ? "••••••••" : ""}
                    />
                  </label>
                ),
              )}
            </>
          )}
        </fieldset>
        {writable && <Save label={txt("保存通道", "Save channel")} {...save} />}
      </form>
    </Drawer>
  );
}
export default function Channels({ refreshAt }: { refreshAt: number }) {
  const [rev, refresh] = useState(0),
    [selected, open] = useState<Kind>();
  const { data, error } = useList<Channel[]>("channels", refreshAt, rev);
  if (!data) return <Status error={error} />;
  return (
    <section className="commerce">
      <div className="line">
        <h2>{txt("已接入通道", "Payment methods")}</h2>
        <small>USD</small>
      </div>
      <div className="table-card">
        <div className="commerce-head">
          <span>{txt("通道", "Channel")}</span>
          <span>{txt("环境", "Environment")}</span>
          <span>{txt("配置版本", "Version")}</span>
          <span>{txt("状态", "Status")}</span>
        </div>
        {(Object.keys(methods) as Kind[]).map((kind) => {
          const { title, Icon } = methods[kind],
            c = data.find((row) => row.kind === kind);
          return (
            <button
              key={kind}
              data-channel={kind}
              className="commerce-row"
              onClick={() => open(kind)}
            >
              <span>
                <span className="method-title">
                  <Icon size={16} /> {title}
                </span>
              </span>
              <span>
                {c
                  ? (
                      {
                        internal: txt("站内", "Internal"),
                        live: txt("正式", "Live"),
                        sandbox: txt("本地模拟", "Sandbox"),
                      } as Record<string, string>
                    )[c.environment]
                  : "—"}
              </span>
              <span>
                {c?.version ?? "—"} {c?.configured ? " · ••••••••" : ""}
              </span>
              <span className="line">
                {c?.enabled
                  ? txt("已启用", "Enabled")
                  : txt("已停用", "Disabled")}
                <ChevronRight size={14} />
              </span>
            </button>
          );
        })}
      </div>
      {selected && (
        <Edit
          kind={selected}
          channel={data.find((c) => c.kind === selected)}
          close={() => open(undefined)}
          done={() => {
            open(undefined);
            refresh(rev + 1);
          }}
        />
      )}
    </section>
  );
}
