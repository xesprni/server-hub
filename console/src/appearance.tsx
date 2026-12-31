import { Settings2, X } from "lucide-react";
import { Dialog } from "./ui/controls";
import { Button } from "./ui/button";
import { english } from "./locale";
import { useAppearance } from "./hooks/useAppearance";
export function Appearance() {
  const { open, show, set, mode, theme, language } = useAppearance();
  const title = english ? "Appearance & language" : "外观与语言";
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        title={title}
        aria-label={title}
        onClick={() => show(true)}
      >
        <Settings2 />
      </Button>
      {open && (
        <Dialog title={title} close={() => show(false)}>
          <div className="dialog preferences">
            <h2>
              {title}
              <Button
                type="button"
                variant="ghost"
                aria-label={english ? "Close" : "关闭"}
                onClick={() => show(false)}
              >
                <X />
              </Button>
            </h2>
            <label>
              {english ? "Mode" : "明暗模式"}
              <select
                name="mode"
                defaultValue={mode}
                onChange={(e) => set("mode", e.target.value)}
              >
                <option value="light">{english ? "Light" : "浅色"}</option>
                <option value="dark">{english ? "Dark" : "深色"}</option>
                <option value="system">
                  {english ? "System" : "跟随系统"}
                </option>
              </select>
            </label>
            <label>
              {english ? "Theme" : "主题"}
              <select
                name="theme"
                defaultValue={theme}
                onChange={(e) => set("theme", e.target.value)}
              >
                <option value="harbor">
                  {english ? "Harbor · Teal" : "港湾青"}
                </option>
                <option value="iris">
                  {english ? "Iris · Indigo" : "鸢尾蓝"}
                </option>
              </select>
            </label>
            <label>
              语言 / Language
              <select
                name="language"
                value={language}
                onChange={(e) => set("language", e.target.value)}
              >
                <option value="zh">简体中文</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>
        </Dialog>
      )}
    </>
  );
}
