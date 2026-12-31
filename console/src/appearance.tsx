import { NativeSelect } from "./ui/controls";
import { flushSync } from "react-dom";
import { useRef, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { Dialog } from "./ui/controls";
import { Button } from "./ui/button";
import { english, phrase } from "./locale";
import {
  accents,
  useAppearance,
  setPreference as set,
} from "./hooks/useAppearance";
const labels = english
  ? ["Cobalt", "Alpine", "Titanium", "Amber"]
  : ["精密钴蓝", "松林冷翠", "钛黑极简", "示波琥珀"];
export function Appearance() {
  const from = useRef<Element | null>(null);
  const [open, show] = useState(false);
  const { mode, theme, reduced } = useAppearance();
  const title = english ? "Appearance & language" : "外观与语言";
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm btn-icon"
        aria-label={title}
        title={title}
        onPointerDown={() => (from.current = document.activeElement)}
        onClick={() => show(true)}
      >
        <SlidersHorizontal />
      </button>
      {open && (
        <Dialog title={title} close={() => show(false)}>
          <div className="dialog preferences">
            <h2>
              {title}
              <Button
                variant="ghost"
                data-dismiss
                className="btn-icon"
                aria-label={phrase("关闭")}
                onClick={() => show(false)}
              >
                <X />
              </Button>
            </h2>
            <label>
              {english ? "Display mode" : "明暗模式"}
              <NativeSelect
                name="mode"
                value={mode}
                onChange={(e) => set("mode", e.target.value)}
              >
                {["light", "dark", "system"].map((v, i) => (
                  <option key={v} value={v}>
                    {
                      (english
                        ? ["Light", "Dark", "System"]
                        : ["浅色", "深色", "跟随系统"])[i]
                    }
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {english ? "Theme" : "主题"}
              <NativeSelect
                name="theme"
                value={theme}
                onChange={(e) => set("theme", e.target.value)}
              >
                {accents.map((v, i) => (
                  <option key={v} value={v}>
                    {labels[i]}
                  </option>
                ))}
              </NativeSelect>
            </label>

            <label>
              语言 / Language
              <NativeSelect
                name="language"
                value={english ? "en" : "zh"}
                onChange={(e) => {
                  const language = e.target.value;
                  flushSync(() => show(false));
                  if (
                    from.current instanceof HTMLElement &&
                    from.current.isConnected
                  )
                    from.current.focus({ preventScroll: true });
                  set("language", language);
                }}
              >
                <option value="zh">简体中文</option>
                <option value="en">English</option>
              </NativeSelect>
            </label>
            <label>
              <input
                type="checkbox"
                checked={reduced}
                onChange={(e) => set("reduced", String(e.target.checked))}
              />
              {english ? "Reduce motion" : "减少动态效果"}
            </label>
            <footer className="actions">
              <Button
                data-dismiss
                variant="outline"
                onClick={() => show(false)}
              >
                {phrase("关闭")}
              </Button>
            </footer>
          </div>
        </Dialog>
      )}
    </>
  );
}
