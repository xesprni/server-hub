import { Services } from "./operations/Services";
import { Capabilities } from "./operations/Capabilities";
import { phrase } from "./locale";
import type { Host as HostData } from "./models";
import type { Run, Form } from "./forms-model";
import { Input, NativeSelect } from "./ui/controls";
import { useHost } from "./hooks/useHost";
import { useConfirmation } from "./ui/confirmation";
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
  const { ask, dialog } = useConfirmation();
  const {
    host,
    uncertain,
    changeTask,
    inspect,
    status,
    listing,
    openPath,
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
    binary,
    setBinary,
    progress,
    file,
  } = useHost(h, ask);
  return (
    <>
      {dialog}
      <div className="actions host-actions">
        {can("monitor") && (
          <Button asChild>
            <a href={"/monitor/" + host}>{phrase("查看监控")}</a>
          </Button>
        )}
        {[
          ["monitor", "summary", phrase("系统概况")],
          ["diagnose", "processes", phrase("进程")],
          ["diagnose", "network", phrase("网络")],
          ["discover", "discover", phrase("发现服务")],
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
                  title: phrase("调整主机组"),
                  path: "/hosts/" + host + "/group",
                  method: "PUT",
                  values: { group: h.grp },
                })
              }
            >
              {phrase("调整主机组")}
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                edit({
                  title: phrase("调整主机权限"),
                  path: "/hosts/" + host + "/policy",
                  method: "PUT",
                  values: { policy: h.policy },
                })
              }
            >
              {phrase("调整权限")}
            </Button>
            <Button
              variant="destructive"
              onClick={async () =>
                (await ask(phrase("撤销主机凭据并断开连接？"))) && run(revoke)
              }
            >
              {phrase("撤销凭据")}
            </Button>
          </>
        )}
      </div>
      <Capabilities h={h} />
      {(can("control") || (can("write") && can("read"))) && (
        <details className="my-4">
          <summary className="cursor-pointer font-medium">
            {phrase("核实未确认的写入或启停任务")}
          </summary>
          <div className="actions">
            <Input
              type="text"
              inputMode="numeric"
              value={uncertain}
              aria-label={phrase("待核实任务编号")}
              placeholder={phrase("原任务编号")}
              onChange={(e) =>
                changeTask(e.target.value.replace(/[^0-9]/g, "").slice(0, 19))
              }
            />
            <Button
              disabled={!uncertain}
              variant="outline"
              onClick={() => run(status)}
            >
              {phrase("查询结果")}
            </Button>
            <Button
              variant="outline"
              disabled={!uncertain}
              onClick={() => run(inspect)}
            >
              {phrase("只读核实")}
            </Button>
          </div>
          <p>
            {phrase(
              "核对当前状态不会再次执行原操作。核实完成前，相关发布保持阻断。",
            )}
          </p>
        </details>
      )}
      <Services
        {...{ h, items, loadingError, adopt, runTask, ask, can, run }}
      />
      {(can("read") || can("write")) && (
        <>
          <h2>{phrase("服务文件")}</h2>
          <div className="actions">
            <NativeSelect
              aria-label={phrase("服务")}
              value={service}
              onChange={(e) => setService(e.target.value)}
            >
              <option value="">{phrase("选择已接管服务")}</option>
              {items
                .filter((i) => i.adopted)
                .map((i) => (
                  <option key={i.id}>{i.id}</option>
                ))}
            </NativeSelect>
            <Input
              placeholder={phrase("文件名")}
              value={path}
              onChange={(e) => setPath(e.target.value)}
            />
            {can("read") && (
              <>
                <Button
                  variant="outline"
                  disabled={!service}
                  onClick={() => run(() => file("list"))}
                >
                  {phrase("目录")}
                </Button>
                <Button
                  variant="outline"
                  disabled={!service || !path}
                  onClick={() => run(() => file("read"))}
                >
                  {phrase("读取")}
                </Button>
                <Button
                  variant="outline"
                  disabled={!service || !path}
                  onClick={() => run(() => file("download"))}
                >
                  {phrase("下载")}
                </Button>
              </>
            )}
          </div>
          {cancel && (
            <Button variant="destructive" onClick={cancel}>
              {phrase("取消上传")}
            </Button>
          )}
          {listing.length > 0 && (
            <section
              aria-label={phrase("目录内容")}
              className="mb-3 rounded-md border border-slate-200 p-2"
            >
              <Button variant="outline" onClick={() => openPath("")}>
                {phrase("返回根目录")}
              </Button>
              {listing.map((p) => (
                <Button key={p} variant="ghost" onClick={() => openPath(p)}>
                  {p}
                </Button>
              ))}
            </section>
          )}
          <p role="status">
            {progress ||
              phrase(
                "相对路径，最大 32 MiB。上传中断后可在本次会话重新选择原文件继续。",
              )}
          </p>
          <textarea
            value={body}
            placeholder={phrase("读取文件后编辑，或输入新文件内容")}
            onChange={(e) => setBody(e.target.value)}
          />
          {can("write") && (
            <div className="actions">
              <Input
                key={JSON.stringify([service, path])}
                type="file"
                onChange={(e) => setBinary(e.target.files?.[0])}
              />
              <Button
                disabled={!service || !path}
                onClick={() => run(() => file("write"))}
              >
                {binary ? phrase("上传") : phrase("保存")}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
