// Shared packaging and serving policy. Never derive a filename from a
// visitor's suffix or from whatever else happens to be in the build tree.
export const noticeFiles = [
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  ...[
    "CC-BY-4.0.txt",
    "CC-BY-SA-4.0.txt",
    "DnsmasqChina-WTFPL-2.0.txt",
    "DomainListCustom-MIT.txt",
    "GPL-2.0.txt",
    "GPL-3.0.txt",
    "Gaoyifan-MIT.txt",
    "LGPL-2.1.txt",
    "README.md",
    "RIPE-NCC.png",
    "RIPE-RIS.txt",
    "RouteViews.png",
    "RouteViews.txt",
    "V2Fly-MIT.txt",
    "WindowsSpyBlocker-MIT.txt",
    "dependencies.tsv",
  ].map((file) => "LICENSES/" + file),
];

export const fontNotices = [
  ["@fontsource/ibm-plex-mono", "ibm-plex-mono-OFL.txt"],
  ["@fontsource-variable/plus-jakarta-sans", "plus-jakarta-sans-OFL.txt"],
];

const common = new Set([...noticeFiles, "bundled-licenses.json"]);
const fonts = new Set(fontNotices.map(([, file]) => file));

export function noticeType(path, portal) {
  const file = path.slice(1);
  if (
    !path.startsWith("/") ||
    !(common.has(file) || (portal && fonts.has(file)))
  )
    return null;
  if (file.endsWith(".png")) return "image/png";
  if (file.endsWith(".json")) return "application/json";
  if (file.endsWith(".tsv")) return "text/tab-separated-values; charset=utf-8";
  if (file.endsWith(".md")) return "text/markdown; charset=utf-8";
  return "text/plain; charset=utf-8";
}

export async function serveNotice(request, assets, type) {
  const head = request.method === "HEAD";
  if (!head && request.method !== "GET")
    return new Response(null, { status: 405 });
  const url = new URL(request.url);
  url.search = "";
  try {
    const source = await assets.fetch(
      new Request(url, { method: request.method, redirect: "manual" }),
    );
    const mime = source.headers.get("content-type") || "";
    if (
      source.status !== 200 ||
      /(?:text\/html|application\/xhtml\+xml)/i.test(mime)
    ) {
      source.body?.cancel().catch(() => {});
      return new Response(null, { status: source.status >= 500 ? 503 : 404 });
    }
    if (head) source.body?.cancel().catch(() => {});
    return new Response(head ? null : source.body, {
      headers: { "Content-Type": type },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
