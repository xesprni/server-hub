import { english } from "../../locale";
// Exact built-in names only. Unknown names and operators' labels stay intact.
const locations = new Map([
  ["香港", ["HK", "Hong Kong"]],
  ["法兰克福", ["FRA", "Frankfurt"]],
  ["首尔", ["SEL", "Seoul"]],
  ["东京", ["TYO", "Tokyo"]],
  ["新加坡", ["SIN", "Singapore"]],
  ["洛杉矶", ["LAX", "Los Angeles"]],
  ["圣何塞", ["SJC", "San Jose"]],
  ["伦敦", ["LON", "London"]],
  ["悉尼", ["SYD", "Sydney"]],
  ["大阪", ["OSA", "Osaka"]],
  ["台北", ["TPE", "Taipei"]],
  ["上海", ["SHA", "Shanghai"]],
  ["北京", ["BJS", "Beijing"]],
  ["广州", ["CAN", "Guangzhou"]],
  ["深圳", ["SZX", "Shenzhen"]],
]);
const labels = new Map([
  ["边缘", "Edge"],
  ["存储", "Storage"],
  ["计算", "Compute"],
  ["生产", "Production"],
  ["测试", "Test"],
  ["核心", "Core"],
  ["备用", "Standby"],
]);
const places = new Map(
  [...locations].flatMap(([zh, [code, en]]) =>
    [zh, en, code].map((k) => [k.toUpperCase(), { code, en, zh }] as const),
  ),
);
export const codeFor = (region?: string) =>
  region
    ? (places.get(region.toUpperCase())?.code ??
      (/^[a-z]{2,3}$/i.test(region) ? region.toUpperCase() : "—"))
    : "—";
export const regionName = (v: string) =>
  english ? (places.get(v.toUpperCase())?.en ?? v) : v;
export const tagName = (v: string) => (english ? (labels.get(v) ?? v) : v);

// Groups are also authorization identifiers. Keep their exact keys visible
// and separate from region names and freely assigned tags.
const groups = new Map([
  ["edge", ["边缘组", "Edge group"]],
  ["storage", ["存储组", "Storage group"]],
  ["compute", ["计算组", "Compute group"]],
]);
export function groupName(id: string) {
  const label = groups.get(id)?.[english ? 1 : 0];
  return label ? label + " (" + id + ")" : id;
}
