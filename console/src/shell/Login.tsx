import { phrase, txt } from "../locale";
import { Logo } from "./Layout";
import { Appearance } from "../appearance";
import { Button, ButtonLabel } from "../ui/button";
import { ArrowRight, LoaderCircle } from "lucide-react";
export function Login({
  busy,
  error,
  login,
}: {
  busy: boolean;
  error: string;
  login: (k: string) => Promise<void>;
}) {
  return (
    <main className="gate">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const key = String(new FormData(e.currentTarget).get("key"));
          e.currentTarget.reset();
          await login(key);
        }}
      >
        <div className="line">
          <Logo />
          <Appearance />
        </div>
        <h1>{phrase("登录运维台")}</h1>
        <label>
          {phrase("个人访问密钥")}
          <input
            type="password"
            name="key"
            autoComplete="current-password"
            required
            minLength={32}
            maxLength={256}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy} aria-busy={busy} aria-label={phrase("登录")}>
          <ButtonLabel
            active={busy}
            idle={txt("登录监控控制台", "Sign in to console")}
            alternate={phrase("操作中…")}
          />
          {busy ? <LoaderCircle className="btn-progress" /> : <ArrowRight />}
        </Button>
        <p className="header-note">
          {txt(
            "使用个人密钥换取短期会话。请勿输入展示授权码或节点凭据。",
            "Use a personal access key. Display and node credentials are not accepted.",
          )}
        </p>
      </form>
    </main>
  );
}
