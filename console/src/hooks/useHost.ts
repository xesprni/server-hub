import { useState, useEffect } from "react";
import type { Host, Instance } from "../models";
import { task } from "../api";
import { hosts } from "../client/actions";
import { upload, download } from "../transfer";
export function useHost(h: Host) {
  const [items, setItems] = useState<Instance[]>([]),
    [service, setService] = useState(""),
    [path, setPath] = useState(""),
    [body, setBody] = useState(""),
    [version, setVersion] = useState(""),
    [binary, setBinary] = useState<File>(),
    [progress, setProgress] = useState(""),
    [loadingError, setError] = useState(""),
    [abort, change] = useState<AbortController>();
  const host = h.id;
  useEffect(() => {
    setError("");
    let active = true;
    hosts
      .instances(host)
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
    };
  }, [h]);
  const transfer = async (op: string) => {
    if (op === "write" && binary) {
      const controller = new AbortController();
      change(controller);
      const result = await upload(
        binary,
        host,
        service,
        path,
        version,
        setProgress,
        controller.signal,
      );
      setVersion(result.version);
      setProgress("上传已核验");
      return result;
    }
    if (op === "download") {
      setVersion(await download(host, service, path, setProgress));
      setProgress("下载已核验");
      return;
    }
    const bytes = new TextEncoder().encode(body);
    if (bytes.length > 262144)
      throw Error("在线编辑上限为 256 KiB，请用分片上传");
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
    if (op === "read" && data.body != null) {
      setBody(
        new TextDecoder().decode(
          Uint8Array.from(atob(data.body), (c) => c.charCodeAt(0)),
        ),
      );
      setVersion(data.version);
      setBinary(undefined);
      return;
    }
    if (op === "write") setVersion(data.version);
    return data;
  };

  const file = async (op: string) => {
    try {
      return await transfer(op);
    } catch (e) {
      if (/edit conflict|state changed|source changed/.test(String(e))) {
        setProgress("文件版本冲突。请先保存本地编辑，再重新读取并合并。");
        throw Error("文件版本冲突，未覆盖远端内容");
      }
      if (/AbortError|cancelled/.test(String(e))) {
        setProgress("上传已取消");
        return;
      }
      throw e;
    } finally {
      change(undefined);
    }
  };
  const adopt = async (i: Instance) => {
    const preview = await hosts.preview(host, i.id);
    const text = [
      host + " / " + i.id,
      preview.instance.info.runtime,
      preview.instance.info.version,
      "关联节点 " + (preview.instance.nodes.join("、") || "无"),
      i.adopted ? "确认解除管理？" : "确认接管？",
    ]
      .filter(Boolean)
      .join("\n");
    if (confirm(text))
      return hosts.adopt(host, i.id, preview.fingerprint, !i.adopted);
  };
  return {
    loadingError,
    adopt,
    runTask: (op: string, id?: string) => task(host, op, id),
    revoke: () => hosts.revoke(host),
    cancel: abort ? () => abort.abort() : undefined,
    host,
    items,
    service,
    setService,
    path,
    setPath,
    body,
    setBody,
    version,
    setVersion,
    binary,
    setBinary,
    progress,
    setProgress,
    file,
  };
}
