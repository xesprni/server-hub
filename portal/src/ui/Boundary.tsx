import { Component, use, useMemo, type ReactNode } from "react";
import { I18n, format, pack, useI18n } from "../i18n";
export class ChunkBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
export function Namespace({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  const { lang, messages } = useI18n();
  const extra = use(pack(lang, name));
  const value = useMemo(
    () => ({ lang, messages, t: format(lang, { ...messages, ...extra }) }),
    [lang, messages, extra],
  );
  return <I18n.Provider value={value}>{children}</I18n.Provider>;
}
export function Problem({ code = "failed" }: { code?: string }) {
  const { t } = useI18n();
  return (
    <section className="notice" role="alert">
      <p>{t(code)}</p>
      <button className="primary" onClick={() => location.reload()}>
        {t("retry")}
      </button>
    </section>
  );
}
export function Loading() {
  return <div role="progressbar" aria-busy="true" className="loader" />;
}
