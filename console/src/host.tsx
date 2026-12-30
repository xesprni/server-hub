import type { Host as HostData } from "./models";
import type { Run, Form } from "./forms-model";
import { Input, NativeSelect } from "./ui/controls";
import { useHost } from "./hooks/useHost";
import { Button } from "./ui/button";
export function Host({
  h,
  can,
  run,
  edit,
}: {
  h: HostData;
  can: (p: string) => boolean;
  run: Run;
  edit: (f: Form) => void;
}) {
  const {
    host,
    cancel,
    loadingError,
    adopt,
    runTask,
    revoke,
    items,
    service,
    setService,
    path,
    setPath,
    body,
    setBody,
    setVersion,
    binary,
    setBinary,
    progress,
    setProgress,
    file,
  } = useHost(h);
  return (
    <>
      <div className="actions">
        {[
          ["monitor", "summary", "系统概况"],
          ["diagnose", "processes", "进程"],
          ["diagnose", "network", "网络"],
          ["discover", "discover", "发现服务"],
        ].map(
          ([p, k, label]) =>
            can(p) && (
              <Button
                key={k}
                variant="outline"
                onClick={() => run(() => runTask(k))}
              >
                {label}
              </Button>
            ),
        )}
        {can("admin") && (
          <>
            <Button
              variant="outline"
              onClick={() =>
                edit({
                  title: "调整主机组",
                  path: "/hosts/" + host + "/group",
                  method: "PUT",
                  values: { group: h.grp },
                })
              }
            >
              调整主机组
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                edit({
                  title: "调整主机权限",
                  path: "/hosts/" + host + "/policy",
                  method: "PUT",
                  values: { policy: h.policy },
                })
              }
            >
              调整权限
            </Button>
            <Button
              variant="destructive"
              onClick={() => confirm("撤销主机凭据并断开连接？") && run(revoke)}
            >
              撤销凭据
            </Button>
          </>
        )}
      </div>
      <p>本地上限　{h.caps.join(" / ") || "尚未注册"}</p>
      <p>已开启　{h.policy.join(" / ") || "无"}</p>
      <h2>服务清单</h2>
      <p>
        {Object.entries(h.engines)
          .map(([k, v]) => k + " · " + v)
          .join("　")}
      </p>
      {loadingError && <p role="alert">{loadingError}</p>}
      {!loadingError && !items.length && (
        <p>尚无服务记录。可执行服务发现，检查本地可用的运行环境。</p>
      )}
      {items.map((i) => (
        <div className="line" key={i.id}>
          <b>{i.id}</b>
          <span>
            {i.info.runtime}　{i.info.status}　{i.adopted ? "已接管" : "只读"}
          </span>
          {can("adopt") && (
            <Button variant="outline" onClick={() => run(() => adopt(i))}>
              {i.adopted ? "解除管理" : "预览接管"}
            </Button>
          )}
          {i.adopted &&
            ["logs", "start", "stop", "restart"].map(
              (op) =>
                can(op === "logs" ? "logs" : "control") && (
                  <Button
                    key={op}
                    variant="ghost"
                    onClick={() => run(() => runTask(op, i.id))}
                  >
                    {op}
                  </Button>
                ),
            )}
        </div>
      ))}
      {(can("read") || can("write")) && (
        <>
          <h2>服务文件</h2>
          <div className="actions">
            <NativeSelect
              aria-label="服务"
              onChange={(e) => {
                setService(e.target.value);
                setProgress("");
                setBinary(undefined);
                setVersion("");
                setBody("");
              }}
            >
              <option value="">选择已接管服务</option>
              {items
                .filter((i) => i.adopted)
                .map((i) => (
                  <option key={i.id}>{i.id}</option>
                ))}
            </NativeSelect>
            <Input
              placeholder="文件名"
              value={path}
              onChange={(e) => {
                setPath(e.target.value);
                setProgress("");
                setVersion("");
                setBody("");
              }}
            />
            {can("read") && (
              <>
                <Button
                  disabled={!service}
                  onClick={() => run(() => file("list"))}
                >
                  目录
                </Button>
                <Button
                  disabled={!service || !path}
                  onClick={() => run(() => file("read"))}
                >
                  读取
                </Button>
                <Button
                  disabled={!service || !path}
                  onClick={() => run(() => file("download"))}
                >
                  下载
                </Button>
              </>
            )}
          </div>
          {cancel && (
            <Button variant="destructive" onClick={cancel}>
              取消上传
            </Button>
          )}
          <p role="status">
            {progress ||
              "相对路径，最大 32 MiB。上传中断后可在本次会话重新选择原文件继续。"}
          </p>
          <textarea
            value={body}
            placeholder="读取文件后编辑，或输入新文件内容"
            onChange={(e) => setBody(e.target.value)}
          />
          {can("write") && (
            <div className="actions">
              <Input
                type="file"
                onChange={(e) => setBinary(e.target.files?.[0])}
              />
              <Button
                disabled={!service || !path}
                onClick={() => run(() => file("write"))}
              >
                {binary ? "上传" : "保存"}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
