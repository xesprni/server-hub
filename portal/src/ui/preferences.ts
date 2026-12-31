export function initialTheme() {
  try {
    const saved = localStorage.getItem("portal-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* Browser storage can be disabled independently of cookies. */
  }
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
export function saveTheme(theme: string) {
  try {
    localStorage.setItem("portal-theme", theme);
  } catch {
    /* Keep this tab's active theme. */
  }
}
export function favicon(path: string, theme: string) {
  const icon = document.getElementById("favicon");
  if (!(icon instanceof HTMLLinkElement)) return;
  if (path.length > 1024 || !/^M[MmLlHhVvCcSsQqTtAaZz0-9., -]+$/.test(path)) {
    icon.href = "data:,";
    return;
  }
  const dark = theme === "dark";
  const mark =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><rect width="30" height="30" rx="8" fill="' +
    (dark ? "white" : "black") +
    '"/><path d="' +
    path +
    '" fill="none" stroke="' +
    (dark ? "black" : "white") +
    '" stroke-width="2"/></svg>';
  icon.href = "data:image/svg+xml," + encodeURIComponent(mark);
}
