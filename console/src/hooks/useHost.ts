import { useState, useEffect } from "react";
import { type Row, task } from "../api";
import { hosts } from "../client/actions";
import { upload, download } from "../transfer";
export function useHost(h: Row) {
  const [items, setItems] = useState<Row[]>([]),
    [service, setService] = useState(""),
    [path, setPath] = useState(""),
    [body, setBody] = useState(""),
    [version, setVersion] = useState(""),
    [binary, setBinary] = useState<File>(),
    [progress, setProgress] = useState("");
  const host = h.id;
  useEffect(() => {
    hosts
      .instances(host)
      .then(setItems)
      .catch(() => setItems([]));
  }, [h]);
  const file = async (op: string) => {
    if (op === "write" && binary) {
      const result = await upload(
        binary,
        host,
        service,
        path,
        version,
        setProgress,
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
        : { path },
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

  return {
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
