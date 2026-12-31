export type FailureKind = "route" | "locale" | "render";
export class AssetError extends Error {
  constructor(readonly kind: Exclude<FailureKind, "render">) {
    super(kind);
  }
}
const attempts = new Map<string, number>();
const asset = /^assets\/[\w.-]+\.(?:css|js)$/;

async function style(path: string, attempt: number) {
  const url = new URL("/" + path, location.origin);
  for (const sheet of Array.from(document.styleSheets)) {
    if (
      !sheet.href ||
      new URL(sheet.href).origin !== url.origin ||
      new URL(sheet.href).pathname !== url.pathname
    )
      continue;
    // Failed cross-origin-mode links can expose a stylesheet whose rules
    // throw SecurityError. Do not count it as a loaded stylesheet.
    try {
      if (sheet.cssRules.length > 0) return;
    } catch {
      continue;
    }
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url.href + "?retry=" + attempt;
  await new Promise<void>((resolve, reject) => {
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new AssetError("route"));
    };
    document.head.append(link);
  });
}

async function fresh(name: string, attempt: number) {
  const manifest = document.getElementsByName("portal-chunk-" + name)[0];
  if (!(manifest instanceof HTMLMetaElement)) return;
  const [script, ...css] = manifest.content.split(",");
  if (
    !asset.test(script) ||
    !script.endsWith(".js") ||
    css.some((p) => !asset.test(p) || !p.endsWith(".css"))
  )
    return;
  await Promise.all(css.map((path) => style(path, attempt)));
  return import(/* @vite-ignore */ "/" + script + "?retry=" + attempt);
}

export async function chunk<T>(
  kind: "route" | "locale",
  name: string,
  load: () => Promise<T>,
): Promise<T> {
  const n = attempts.get(name) ?? 0;
  try {
    if (n) {
      const module = await fresh(name, n);
      if (module) return kind === "locale" ? module.default : module;
    }
    return await load();
  } catch {
    attempts.set(name, n + 1);
    throw new AssetError(kind);
  }
}
