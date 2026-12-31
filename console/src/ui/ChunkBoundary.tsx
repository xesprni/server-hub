import {
  Component,
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { CloudOff } from "lucide-react";
import { phrase, txt } from "../locale";
import { Button } from "./button";
import { Dialog } from "./controls";
import { Loading } from "./loading";
import { retryImport } from "./retryImport";

type Props = { children: ReactNode; route: string; close?: () => void };

export class ChunkBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: Props) {
    // Changing a query in a healthy view must never remount its draft.
    if (this.state.failed && previous.route !== this.props.route) this.retry();
  }
  retry = () => this.setState({ failed: false });

  render() {
    if (!this.state.failed) return this.props.children;
    const { close } = this.props;
    const title = txt("暂时无法加载此视图", "This view could not load");
    const card = (
      <section role="alert" className="state-panel">
        <div className="state-panel-icon warn">
          <CloudOff />
        </div>
        <h3>{title}</h3>
        <p>
          {txt(
            "请检查网络后重试。如果版本已更新，请先保存其他更改，再刷新页面。",
            "Check your connection and retry. If a new version is available, save other changes before refreshing.",
          )}
        </p>
        <div className="state-panel-actions">
          <Button onClick={this.retry}>
            {txt("重试加载", "Retry loading")}
          </Button>
          <Button variant="outline" onClick={() => location.reload()}>
            {txt("刷新页面", "Refresh page")}
          </Button>
          {close && (
            <Button variant="ghost" data-dismiss>
              {phrase("关闭")}
            </Button>
          )}
        </div>
      </section>
    );
    return close ? (
      <Dialog title={title} close={close}>
        {card}
      </Dialog>
    ) : (
      card
    );
  }
}

// Keep each boundary around just one lazy child, including overlays. SessionRoot
// already replaces the entire tree on a session generation change.
export function lazyChunk<M, P extends object>(
  name: string,
  load: () => Promise<M>,
  pick: (module: M) => ComponentType<P>,
  close?: (props: P) => void,
) {
  let failures = 0;
  function Slot(props: P) {
    // React.lazy memoizes rejected promises. The failed slot is discarded,
    // so retry and subsequent visits receive a new lazy component.
    const [View] = useState(() =>
      lazy(async () => {
        try {
          const module = failures
            ? await retryImport(name, failures, load)
            : await load();
          return { default: pick(module) };
        } catch (error) {
          failures++;
          throw error;
        }
      }),
    );
    return (
      <Suspense fallback={close ? null : <Loading />}>
        <View {...props} />
      </Suspense>
    );
  }
  return function Chunk(props: P) {
    return (
      <ChunkBoundary
        route={location.pathname + location.search}
        close={close ? () => close(props) : undefined}
      >
        <Slot {...props} />
      </ChunkBoundary>
    );
  };
}
