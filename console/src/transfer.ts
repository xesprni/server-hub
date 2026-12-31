import { lifetime } from "./client/session";
import { phrase } from "./locale";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Task, Transfer, Receipt } from "./models";
import { request, sleep, checkUncertain } from "./api";
const part = 128 * 1024;
const digest = (b: Uint8Array) => bytesToHex(sha256(b));
const decode = (s: string) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
async function receipt(task: Task) {
  for (let i = 0; i < 240; i++) {
    await sleep(250);
    const r = await request<Receipt>(task.url);
    if (["queued", "sent"].includes(r.state)) continue;
    checkUncertain(r.state, task.url);
    if (!r.result?.ok) throw Error(r.result?.error || r.state);
    return r.result.data;
  }
  throw Error(phrase("主机未及时回执，可稍后用同一文件续传"));
}
async function checksum(file: File, signal: AbortSignal) {
  signal.throwIfAborted();
  const hasher = sha256.create();
  for (let start = 0; start < file.size; start += part) {
    const data = await file.slice(start, start + part).arrayBuffer();
    signal.throwIfAborted();
    hasher.update(new Uint8Array(data));
  }
  return bytesToHex(hasher.digest());
}
export async function upload(
  file: File,
  host: string,
  service: string,
  path: string,
  version: string,
  progress: (s: string) => void,
  signal: AbortSignal,
) {
  if (file.size > 32 * 1024 * 1024)
    throw Error(phrase("单个文件不能超过 32 MiB"));
  const session = lifetime();
  const hash = await checksum(file, AbortSignal.any([session, signal]));
  session.throwIfAborted();
  signal.throwIfAborted();
  const key = "upload:" + JSON.stringify([host, service, path, hash, version]);
  let info: Transfer | undefined;
  const id = sessionStorage.getItem(key);
  if (id) {
    try {
      info = await request("/transfers/" + id);
    } catch (err) {
      signal.throwIfAborted();
      if (!(err instanceof Error) || err.message !== "not found") throw err;
      sessionStorage.removeItem(key);
    }
    signal.throwIfAborted();
    if (
      info &&
      (info.meta.host !== host ||
        info.meta.path !== path ||
        info.meta.service !== service ||
        info.meta.digest !== hash ||
        info.meta.size !== file.size ||
        info.meta.mode !== "write")
    )
      throw Error(phrase("续传记录与文件不符"));
    if (info?.meta.state === "complete") {
      sessionStorage.removeItem(key);
      return { version: hash };
    }
    if (info?.meta.state === "failed" || info?.meta.state === "cancelled")
      info = undefined;
  }
  signal.throwIfAborted();
  if (!info)
    info = await request("/transfers", {
      host,
      service,
      path,
      version,
      mode: "write",
      size: file.size,
      sha256: hash,
    });
  const url = "/transfers/" + info!.transfer;
  let cancellation: Promise<boolean> | undefined;
  const cancel = () => {
    if (session.aborted) return;
    progress(phrase("正在确认取消"));
    cancellation ??= request(url + "/cancel", {})
      .then((r) => {
        if (r.state !== "cancelled") return false;
        sessionStorage.removeItem(key);
        return true;
      })
      .catch(() => false);
  };
  sessionStorage.setItem(key, info!.transfer);
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    const pending: Promise<unknown>[] = [];
    for (let i = 0; i < info!.parts; i++) {
      if (signal.aborted) break;
      if (info!.steps.some((r) => r.part === i && r.state === "success"))
        continue;
      const b = new Uint8Array(
        await file.slice(i * part, (i + 1) * part).arrayBuffer(),
      );
      if (signal.aborted) break;
      const body = btoa(Array.from(b, (x) => String.fromCharCode(x)).join(""));
      pending.push(
        request<Task>(
          url + "/parts/" + i,
          { sha256: digest(b), body },
          "PUT",
        ).then(receipt),
      );
      if (pending.length >= 4 || i === info!.parts - 1) {
        await Promise.all(pending.splice(0));
        if (!signal.aborted)
          progress(phrase("上传 ") + (i + 1) + "/" + info!.parts);
      }
    }
    await Promise.all(pending);
  } catch (e) {
    if (!signal.aborted) throw e;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
  session.throwIfAborted();
  if (cancellation) {
    if (!(await cancellation)) throw Error(phrase("取消未确认"));
    throw new DOMException(phrase("上传已取消"), "AbortError");
  }
  progress(phrase("正在提交，已不能取消"));
  const result = await receipt(await request<Task>(url + "/complete", {}));
  if (result.version !== hash) throw Error(phrase("整文件校验失败"));
  sessionStorage.removeItem(key);
  return result;
}
export async function download(
  host: string,
  service: string,
  path: string,
  progress: (s: string) => void,
) {
  const session = lifetime();
  const task = await request<Task>("/transfers", {
    host,
    service,
    path,
    mode: "read",
  });
  const meta = await receipt(task);
  const url = "/transfers/" + task.transfer;
  const hasher = sha256.create();
  const parts = Math.ceil(meta.size / part);
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      session.throwIfAborted();
      if (i === parts) {
        if (bytesToHex(hasher.digest()) !== meta.version)
          throw Error(phrase("文件校验失败"));
        controller.close();
        return;
      }
      const data = await receipt(await request<Task>(url + "/parts/" + i, {}));
      const bytes = decode(data.body);
      if (data.version !== meta.version || digest(bytes) !== data.sha256)
        throw Error(phrase("版本冲突或分片损坏"));
      hasher.update(bytes);
      controller.enqueue(bytes);
      progress(phrase("下载 ") + ++i + "/" + parts);
    },
  });
  try {
    const blob = await new Response(stream).blob();
    session.throwIfAborted();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = path.split("/").at(-1)!;
    link.click();
    const release = () => {
      URL.revokeObjectURL(link.href);
      session.removeEventListener("abort", release);
    };
    session.addEventListener("abort", release, { once: true });
    setTimeout(release, 30000);
    return meta.version;
  } finally {
    if (!session.aborted) await request(url + "/cancel", {}).catch(() => {});
  }
}
