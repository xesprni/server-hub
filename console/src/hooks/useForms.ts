import { phrase } from "../locale";
import { useEffect, useRef, useState } from "react";
import { base } from "../api";
import { submit } from "../client/forms";
import { releases } from "../client/actions";
import type { Form } from "../forms-model";
import { type Row, output } from "../models";
export function useEditor(form: Form, done: (r: Row) => void) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function save(fd: FormData) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await submit(form, fd);
      if (active.current) done(output(result));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return { save, error, busy };
}
export function useOutput(data: Row) {
  const secret =
    typeof data.link === "string"
      ? base + data.link
      : String(data.enrollment || data.key || "");
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setNotice(phrase("已复制"));
    } catch {
      setNotice(phrase("剪贴板不可用，请手动选择并复制凭据"));
    }
  }
  return { secret, notice, copy, send: (v: Row) => releases.submit(data, v) };
}
