import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useI18n } from "../i18n";
import "./fields.css";
export function Password({
  label,
  fresh = false,
  name = "password",
  value,
  update,
}: {
  label: string;
  fresh?: boolean;
  name?: string;
  value?: string;
  update?: (s: string) => void;
}) {
  const [show, reveal] = useState(false),
    [p, set] = useState("");
  const { t } = useI18n();
  const password = value ?? p;
  const strength = password.length
    ? 1 +
      Number(password.length >= 10) +
      Number(password.length >= 12 && /\d/.test(password)) +
      Number(password.length >= 14 && /[^a-zA-Z0-9]/.test(password))
    : 0;
  return (
    <div className="password">
      <label>
        {label}
        <input
          required
          autoComplete={fresh ? "new-password" : "current-password"}
          name={name}
          type={show ? "text" : "password"}
          value={password}
          onChange={(e) => (update ?? set)(e.target.value)}
          minLength={fresh ? 10 : undefined}
          maxLength={128}
        />
      </label>
      <button
        type="button"
        className="icon"
        aria-label={t(show ? "hide" : "show")}
        onClick={() => reveal(!show)}
      >
        {show ? <EyeOff /> : <Eye />}
      </button>
      {fresh && (
        <>
          <div
            className="strength"
            role="meter"
            aria-label={t("strength")}
            aria-valuemin={0}
            aria-valuemax={4}
            aria-valuenow={strength}
          >
            {[0, 1, 2, 3].map((i) => (
              <i key={i} data-on={strength > i} />
            ))}
          </div>
          <small>{t("guide")}</small>
        </>
      )}
    </div>
  );
}
