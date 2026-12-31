// Retry only build-generated, same-origin assets. Do not derive import URLs
// from network errors, route parameters, or server-provided business data.
const asset = /^assets\/[\w.-]+\.(js|css)$/;
function stylesheet(path: string, attempt: number) {
  const url = new URL("/" + path, location.origin);
  if (
    Array.from(document.styleSheets).some(
      (sheet) =>
        sheet.href &&
        new URL(sheet.href).origin === url.origin &&
        new URL(sheet.href).pathname === url.pathname &&
        sheet.cssRules.length > 0,
    )
  )
    return;
  url.searchParams.set("retry", String(attempt));
  return new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url.href;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error("Stylesheet unavailable"));
    };
    document.head.append(link);
  });
}

export async function retryImport<M>(
  name: string,
  attempt: number,
  load: () => Promise<M>,
): Promise<M> {
  const manifest = document.head.querySelector<HTMLMetaElement>(
    'meta[name="hub-chunk-' + name + '"]',
  );
  if (!manifest) return load();
  const [script, ...css] = manifest.content.split(",");
  if (
    !asset.test(script) ||
    !script.endsWith(".js") ||
    css.some((p) => !asset.test(p) || !p.endsWith(".css"))
  )
    return load();
  // Failed module URLs can remain in the browser's module map. A unique
  // query issues a new request without replacing the document or session.
  await Promise.all(css.map((path) => stylesheet(path, attempt)));
  return import(/* @vite-ignore */ "/" + script + "?retry=" + attempt);
}
