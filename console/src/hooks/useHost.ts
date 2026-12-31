import { phrase, txt } from "../locale";
import { useState, useEffect, useRef } from "react";
import type { Host, Instance } from "../models";
import { task } from "../api";
import { hosts } from "../client/actions";
import { upload, download } from "../transfer";
export function useHost(h: Host, ask: (message: string) => Promise<boolean>) {
  const [items, setItems] = useState<Instance[]>([]),
    [listing, list] = useState<string[]>([]),
    [service, setService] = useState(""),
    [path, setPath] = useState(""),
    [saved, remember] = useState(""),
    [body, setBody] = useState(""),
    [version, setVersion] = useState(""),
    [binary, setBinary] = useState<File>(),
    [progress, setProgress] = useState(""),
    [loadingError, setError] = useState(""),
    [abort, change] = useState<AbortController>();
  const host = h.id;
  const context = useRef(0);
  const inflight = useRef<AbortController | undefined>(undefined);
  const clear = () => {
    context.current++;
    inflight.current?.abort();
    inflight.current = undefined;
    change(undefined);
    list([]);
    setPath("");
    setProgress("");
    setBody("");
    remember("");
    setVersion("");
    setBinary(undefined);
  };
  useEffect(() => {
    clear();
    setService("");
    return () => {
      context.current++;
      inflight.current?.abort();
    };
  }, [host]);
  useEffect(() => {
    setError("");
    let active = true;
    const controller = new AbortController();
    hosts
      .instances(host, controller.signal)
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch((e) => {
        if (active) {
          setItems([]);
          setError(String(e));
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [h]);
  const transfer = async (op: string, generation: number) => {
    const update = (s: string) => {
      if (context.current === generation) setProgress(s);
    };
    if (op === "write" && binary) {
      const controller = new AbortController();
      inflight.current = controller;
      change(controller);
      update(phrase("正在计算文件校验值"));
      const result = await upload(
        binary,
        host,
        service,
        path,
        version,
        update,
        controller.signal,
      );
      if (generation !== context.current) return;
      controller.signal.throwIfAborted();
      setVersion(result.version);
      setBody("");
      remember("");
      setProgress(phrase("上传已核验"));
      return result;
    }
    if (op === "download") {
      const verified = await download(host, service, path, update);
      if (generation !== context.current) return;
      setVersion(verified);
      setBody("");
      remember("");
      setProgress(phrase("下载已核验"));
      return;
    }
    const bytes =
      op === "write" ? new TextEncoder().encode(body) : new Uint8Array();
    if (bytes.length > 262144)
      throw Error(phrase("在线编辑上限为 256 KiB，请用分片上传"));
    const data = await task(
      host,
      op,
      service,
      op === "write"
        ? {
            path,
            version,
            body: btoa(
              Array.from(bytes, (x) => String.fromCharCode(x)).join(""),
            ),
          }
        : path
          ? { path }
          : {},
    );
    if (generation !== context.current) return;
    if (op === "list" && Array.isArray(data)) {
      list(data.filter((s): s is string => typeof s === "string"));
      setProgress(
        data.length ? phrase("选择文件或目录") : phrase("此范围内没有可见文件"),
      );
      return;
    }
    if (op === "read" && data.body != null) {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(atob(data.body), (c) => c.charCodeAt(0)),
      );
      setBody(text);
      remember(text);
      setProgress("");
      setVersion(data.version);
      setBinary(undefined);
      return;
    }
    if (op === "write") {
      setVersion(data.version);
      remember(body);
      setProgress(txt("已保存", "Saved"));
    }
    return data;
  };

  const file = async (op: string) => {
    const generation = ++context.current;
    try {
      return await transfer(op, generation);
    } catch (e) {
      if (generation !== context.current) return;
      if (/edit conflict|state changed|source changed/.test(String(e))) {
        setProgress(
          phrase("文件版本冲突。请先保存本地编辑，再重新读取并合并。"),
        );
        throw Error(phrase("文件版本冲突，未覆盖远端内容"));
      }
      if (String(e).includes(phrase("取消未确认"))) {
        setProgress(phrase("取消未确认，请刷新检查传输状态"));
        return;
      }
      if (e instanceof DOMException && e.name === "AbortError") {
        setProgress(phrase("上传已取消"));
        return;
      }
      throw e;
    } finally {
      if (generation === context.current) {
        inflight.current = undefined;
        change(undefined);
      }
    }
  };
  const adopt = async (i: Instance) => {
    const preview = await hosts.preview(host, i.id);
    const text = [
      host + " / " + i.id,
      preview.instance.info.runtime,
      preview.instance.info.version,
      txt("指纹", "Fingerprint") + " · " + preview.fingerprint,
      phrase("关联节点 ") + (preview.instance.nodes.join("、") || phrase("无")),
      i.adopted ? phrase("确认解除管理？") : phrase("确认接管？"),
    ]
      .filter(Boolean)
      .join("\n");
    if (await ask(text))
      return hosts.adopt(host, i.id, preview.fingerprint, !i.adopted);
  };
  const [uncertain, changeTask] = useState("");
  const inspect = async () => {
    if (!/^[1-9][0-9]{0,18}$/.test(uncertain))
      throw Error(phrase("请输入有效任务编号"));
    if (
      !(await ask(
        phrase("只读核对任务 ") +
          uncertain +
          phrase(" 的当前文件版本或运行状态？"),
      ))
    )
      return;
    return hosts.inspect(uncertain);
  };
  return {
    uncertain,
    changeTask,
    inspect,
    status: () => hosts.result(uncertain),
    listing,
    openPath: (p: string) => {
      clear();
      setPath(p.replace(/\/$/, ""));
      setBody("");
      setVersion("");
      setBinary(undefined);
      setProgress(p.endsWith("/") ? phrase("点击目录进入此路径") : "");
    },
    loadingError,
    adopt,
    runTask: (op: string, id?: string) => task(host, op, id),

    cancel:
      abort && !progress.startsWith(phrase("正在提交"))
        ? () => abort.abort()
        : undefined,
    host,
    items,
    service,
    setService: (next: string) => {
      clear();
      setService(next);
    },
    path,
    setPath: (next: string) => {
      clear();
      setPath(next);
    },
    body,
    saved,
    setBody,
    version,
    binary,
    setBinary,
    progress,
    file,
  };
}
