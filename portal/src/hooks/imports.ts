export const clash = "Clash Verge / Mihomo";
export function imports(url: string, route: string, name: string): string[][] {
  if (!URL.canParse(url)) return [];
  const parsed = new URL(url);
  if (
    parsed.href !== url ||
    url.includes("%") ||
    !parsed.pathname.startsWith(route ? "/routing/download/" : "/subscribe/")
  )
    return [];
  if (
    !/^https:$/.test(parsed.protocol) &&
    !(parsed.protocol === "http:" && parsed.hostname === "127.0.0.1")
  )
    return [];
  if (
    !/^\/(subscribe|routing\/download)\/[a-f0-9]{64}$/.test(parsed.pathname) ||
    parsed.search ||
    parsed.hash ||
    parsed.username ||
    parsed.password
  )
    return [];
  const target = (fmt: string) =>
    encodeURIComponent(route ? url : url + "?format=" + fmt);
  const pairs = [
    [
      clash,
      "clash://install-config?url=" +
        target("clashmeta") +
        "&name=" +
        encodeURIComponent(name),
    ],
    [
      "Shadowrocket",
      route
        ? "shadowrocket://config/add/" + target("")
        : "shadowrocket://add/sub://" +
          btoa(url + "?format=shadowrocket")
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replace(/=+$/, "") +
          "?remark=" +
          encodeURIComponent(name),
    ],
    [
      "sing-box",
      "sing-box://import-remote-profile?url=" +
        target("singbox") +
        "#" +
        encodeURIComponent(name),
    ],
  ];
  return route === "mihomo"
    ? [pairs[0]]
    : route === "shadowrocket"
      ? [pairs[1]]
      : route
        ? []
        : pairs;
}
