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
      <div className="actions">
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
      <p>
        {phrase("本地上限")}
        {h.caps.join(" / ") || phrase("尚未注册")}
      </p>
      <p>
        {phrase("已开启")}
        {h.policy.join(" / ") || phrase("无")}
      </p>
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
            <Button disabled={!uncertain} onClick={() => run(inspect)}>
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
      <h2>{phrase("服务清单")}</h2>
      <p>
        {Object.entries(h.engines)
          .map(([k, v]) => k + " · " + v)
          .join("　")}
      </p>
      {loadingError && <p role="alert">{loadingError}</p>}
      {!loadingError && !items.length && (
        <p>
          {phrase("尚无服务记录。可执行服务发现，检查本地可用的运行环境。")}
        </p>
      )}
      {items.map((i) => (
        <div className="line" key={i.id}>
          <b>{i.id}</b>
          <span>
            {i.info.runtime}　{i.info.status}　{i.info.blocked || ""}　
            {i.adopted ? phrase("已接管") : phrase("只读")}
          </span>
          {can("adopt") && (
            <Button variant="outline" onClick={() => run(() => adopt(i))}>
              {i.adopted ? phrase("解除管理") : phrase("预览接管")}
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
                  disabled={!service}
                  onClick={() => run(() => file("list"))}
                >
                  {phrase("目录")}
                </Button>
                <Button
                  disabled={!service || !path}
                  onClick={() => run(() => file("read"))}
                >
                  {phrase("读取")}
                </Button>
                <Button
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
