export function formatBytes(n: bigint, lang: string) {
  const units = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
  let scale = 1n,
    i = 0;
  while (i < units.length - 1 && n >= scale * 1000n) {
    scale *= 1000n;
    i++;
  }
  return (
    new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(
      Number((n * 100n) / scale) / 100,
    ) +
    " " +
    units[i]
  );
}
