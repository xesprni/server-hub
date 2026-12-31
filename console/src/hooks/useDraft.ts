import { useEffect, useRef, useState, type FormEvent } from "react";
import { txt } from "../locale";

// Native history traversals, refreshes and closing a window can only use the
// browser prompt. In-document target changes are checked before mutation.
export function useDraft(dirty: boolean) {
  const current = useRef(dirty);
  current.current = dirty;
  useEffect(() => {
    if (!dirty) return;
    const unload = (e: BeforeUnloadEvent) => {
      if (!current.current) return;
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty]);
  return () =>
    !current.current ||
    window.confirm(
      txt(
        "有未保存的更改。确定放弃并离开？",
        "Discard your unsaved changes and leave?",
      ),
    );
}
export function useFormDraft(active: boolean) {
  const [dirty, mark] = useState(false);
  const snapshot = useRef("");
  useEffect(() => {
    if (!active) {
      snapshot.current = "";
      mark(false);
    }
  }, [active]);
  const capture = (form: HTMLFormElement | null) => {
    if (active && form && !snapshot.current) snapshot.current = values(form);
  };
  const track = (e: FormEvent<HTMLFormElement>) => {
    if (!active) return;
    const form = e.currentTarget;
    queueMicrotask(() => {
      if (form.isConnected) mark(values(form) !== snapshot.current);
    });
  };
  return { capture, track, dirty, allow: useDraft(dirty && active) };
}
function values(form: HTMLFormElement) {
  return JSON.stringify(Array.from(new FormData(form)));
}
