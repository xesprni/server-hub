import { phrase, txt } from "../locale";
import { Button } from "./button";
export function QueryState({
  state,
}: {
  state: { loading: boolean; error?: string; reload: () => void };
}) {
  if (state.loading)
    return (
      <span role="status" className="hint">
        {txt("加载中…", "Loading…")}
      </span>
    );
  if (state.error)
    return (
      <p role="alert">
        {state.error}{" "}
        <Button type="button" variant="outline" onClick={state.reload}>
          {phrase("重试")}
        </Button>
      </p>
    );
  return null;
}
