import {
  Component,
  lazy,
  useMemo,
  type ComponentType,
  type ReactNode,
} from "react";
import { I18n, format, usePack, useI18n } from "../i18n";
import { chunk, AssetError, type FailureKind } from "./chunks";
const invalidate = new WeakMap<AssetError, () => void>();
type Props = {
  children: ReactNode;
  fallback: (retry: () => void, kind: FailureKind) => ReactNode;
};
export class ChunkBoundary extends Component<
  Props,
  { failure: FailureKind | null }
> {
  state: { failure: FailureKind | null } = { failure: null };
  static getDerivedStateFromError(error: unknown) {
    return { failure: error instanceof AssetError ? error.kind : "render" };
  }
  componentDidCatch(error: unknown) {
    // Only fixed categories reach diagnostics. Errors may contain user input,
    // session state, URLs or stack traces.
    const category = error instanceof AssetError ? error.kind : "render";
    if (error instanceof AssetError) invalidate.get(error)?.();
    performance.mark("portal." + category);
    window.dispatchEvent(
      new CustomEvent("portal-failure", { detail: { category } }),
    );
  }
  render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    return this.props.fallback(() => this.setState({ failure: null }), failure);
  }
}

// The failed lazy instance is discarded when its boundary renders fallback.
export function page<P extends object>(
  name: string,
  load: () => Promise<{ default: ComponentType<P> }>,
) {
  // Keep one instance across React's speculative mount attempts. Reset only
  // after the boundary commits the failure, never on an uncommitted render.
  const create = () =>
    lazy(() =>
      chunk("route", name, load).catch((error: unknown) => {
        if (error instanceof AssetError)
          invalidate.set(error, () => {
            View = create();
          });
        throw error;
      }),
    );
  let View = create();
  return function Slot(props: P) {
    return <View {...props} />;
  };
}
export function Namespace({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  const { lang, messages } = useI18n();
  const extra = usePack(lang, name);
  const value = useMemo(
    () => ({ lang, messages, t: format(lang, { ...messages, ...extra }) }),
    [lang, messages, extra],
  );
  if (!extra) return <Loading />;
  return <I18n.Provider value={value}>{children}</I18n.Provider>;
}
export function Problem({
  code = "failed",
  retry,
}: {
  code?: string;
  retry?: () => void;
}) {
  const { t } = useI18n();
  return (
    <section className="notice" role="alert">
      <p>{t(code)}</p>
      <div className="buttons">
        {retry && (
          <button className="primary" onClick={retry}>
            {t("tryAgain")}
          </button>
        )}
        <button
          className={retry ? "secondary" : "primary"}
          onClick={() => location.reload()}
        >
          {t("retry")}
        </button>
      </div>
    </section>
  );
}
export function Loading() {
  return <div role="progressbar" aria-busy="true" className="loader" />;
}
