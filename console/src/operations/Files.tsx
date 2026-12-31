import { useRef, useState } from "react";
import { FileText, Folder, Upload, Download } from "lucide-react";
import type { useHost } from "../hooks/useHost";
import { useDraft } from "../hooks/useDraft";
import { Button } from "../ui/button";
import { Input, NativeSelect, Dialog } from "../ui/controls";
import { phrase, txt } from "../locale";

type FilesContext = ReturnType<typeof useHost>;
export function Files({
  context: c,
  read,
  write,
}: {
  context: FilesContext;
  read: boolean;
  write: boolean;
}) {
  const [view, show] = useState<"edit" | "upload">();
  const [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const allow = useDraft(view === "edit" && c.body !== c.saved);
  const title =
    view === "upload"
      ? txt("分片上传", "Chunked upload")
      : txt("在线编辑", "File editor");
  const close = () => {
    c.setBody(c.saved);
    show(undefined);
    fail("");
  };
  async function perform(op: string) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await c.file(op);
      if (op === "read") show("edit");
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  const ready = !!c.service && !!c.path && !busy;
  const status = (
    <>
      <p role="status">{c.progress}</p>
      {error && <p role="alert">{error}</p>}
    </>
  );
  const download = (
    <Button
      variant="outline"
      disabled={!ready}
      onClick={() => perform("download")}
    >
      <Download />
      {phrase("下载")}
    </Button>
  );
  return (
    <section id="service-files" className="service-files">
      <h2>{phrase("服务文件")}</h2>
      <p className="hint">
        {txt(
          "使用相对路径。在线编辑上限 256 KiB，校验传输上限 32 MiB。",
          "Use relative paths. Edit up to 256 KiB and transfer up to 32 MiB with verification.",
        )}
      </p>
      <div className="actions">
        <NativeSelect
          aria-label={phrase("服务")}
          value={c.service}
          disabled={busy}
          onChange={(e) => {
            c.setService(e.target.value);
            fail("");
          }}
        >
          <option value="">{phrase("选择已接管服务")}</option>
          {c.items
            .filter((i) => i.adopted)
            .map((i) => (
              <option key={i.id}>{i.id}</option>
            ))}
        </NativeSelect>
        <Input
          placeholder={phrase("文件名")}
          aria-label={phrase("文件名")}
          disabled={busy}
          value={c.path}
          onChange={(e) => {
            c.setPath(e.target.value);
            fail("");
          }}
        />
        {read && (
          <>
            <Button
              variant="outline"
              disabled={!c.service || busy}
              onClick={() => perform("list")}
            >
              <Folder />
              {phrase("目录")}
            </Button>
            <Button
              variant="outline"
              disabled={!ready}
              onClick={() => perform("read")}
            >
              <FileText />
              {phrase("读取")}
            </Button>
            {!view && download}
          </>
        )}
        {write && (
          <>
            <Button
              variant="outline"
              disabled={!ready}
              onClick={() => {
                c.setBinary(undefined);
                show("edit");
              }}
            >
              {txt("在线编辑", "Edit text")}
            </Button>
            <Button disabled={!ready} onClick={() => show("upload")}>
              <Upload />
              {txt("分片上传", "Chunked upload")}
            </Button>
          </>
        )}
      </div>
      {c.listing.length > 0 && (
        <section className="file-list" aria-label={phrase("目录内容")}>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => c.openPath("")}
          >
            {phrase("返回根目录")}
          </Button>
          {c.listing.map((p) => (
            <Button
              key={p}
              variant="ghost"
              disabled={busy}
              onClick={() => c.openPath(p)}
            >
              {p.endsWith("/") ? <Folder /> : <FileText />}
              {p}
            </Button>
          ))}
        </section>
      )}
      {!view && status}
      {view && (
        <Dialog
          drawer
          title={title}
          canDismiss={() => !busy && allow()}
          close={close}
        >
          <section className="dialog file-panel">
            <h2>
              {title}
              <Button data-dismiss disabled={busy} variant="ghost">
                {phrase("关闭")}
              </Button>
            </h2>
            <p className="mono">
              {c.service} / {c.path}
            </p>
            {view === "edit" ? (
              <>
                <textarea
                  readOnly={!write || busy}
                  value={c.body}
                  placeholder={phrase("读取文件后编辑，或输入新文件内容")}
                  spellCheck="false"
                  onChange={(e) => c.setBody(e.target.value)}
                />
                <p className="hint">
                  {new TextEncoder().encode(c.body).length.toLocaleString()} B /
                  256 KiB
                </p>
                <div className="actions">
                  {write && (
                    <Button disabled={busy} onClick={() => perform("write")}>
                      {phrase("保存")}
                    </Button>
                  )}
                  {read && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        if (allow()) void perform("read");
                      }}
                    >
                      {txt("重新读取", "Reload file")}
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <>
                <p>
                  {txt(
                    "128 KiB 分片，最多四片并发。本次会话重选原文件可继续上传。",
                    "128 KiB chunks, four at a time. Select the original file in this session to resume.",
                  )}
                </p>
                <input
                  type="file"
                  ref={input}
                  hidden
                  onChange={(e) => c.setBinary(e.target.files?.[0])}
                />
                <Button
                  className="pick-file"
                  disabled={busy}
                  variant="outline"
                  onClick={() => input.current?.click()}
                >
                  <Upload />
                  {txt("选择本机文件", "Choose local file")}
                </Button>
                {c.binary && (
                  <p>
                    {c.binary.name} · {c.binary.size.toLocaleString()} B
                  </p>
                )}
                <div className="actions">
                  <Button
                    disabled={!c.binary || busy}
                    onClick={() => perform("write")}
                  >
                    {phrase("上传")}
                  </Button>
                  {c.cancel && (
                    <Button variant="destructive" onClick={c.cancel}>
                      {phrase("取消上传")}
                    </Button>
                  )}
                  {read && download}
                </div>
              </>
            )}
            {status}
          </section>
        </Dialog>
      )}
    </section>
  );
}
