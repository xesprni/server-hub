import { IntlMessageFormat } from "intl-messageformat";
import { createContext, useContext } from "react";
import { cookie } from "../client/http";
export type Language = {
  tag: string;
  name: string;
  english: string;
  short: string;
  region: string;
  dir: "ltr" | "rtl";
  aliases: string[];
  fallback: string[];
};
export const languages = Object.values(
  import.meta.glob<Language>("../../locales/*/meta.json", {
    eager: true,
    import: "default",
  }),
);
export function locale(value: string | null | undefined) {
  const v = value?.toLowerCase();
  return languages.find(
    (m) =>
      m.tag.toLowerCase() === v || m.aliases.some((a) => a.toLowerCase() === v),
  )?.tag;
}
export const initial = () =>
  locale(new URLSearchParams(location.search).get("lang")) ||
  locale(cookie("portal_lang_" + location.port)) ||
  navigator.languages
    .map((v) => locale(v) || locale(v.split("-")[0]))
    .find(Boolean) ||
  "en";
export const meta = (tag: string) => languages.find((m) => m.tag === tag)!;
type Messages = Record<string, string>;
const modules = import.meta.glob<Messages>(
  ["../../locales/*/*.json", "!../../locales/*/meta.json"],
  {
    import: "default",
  },
);
const cache = new Map<string, Promise<Messages>>();
export function pack(lang: string, namespace: string) {
  const key = "../../locales/" + lang + "/" + namespace + ".json";
  if (!cache.has(key)) cache.set(key, modules[key]());
  return cache.get(key)!;
}
export function format(lang: string, dict: Messages) {
  const messages = new Map<string, IntlMessageFormat>();
  return (key: string, args?: Record<string, number | string>) => {
    if (!messages.has(key))
      messages.set(
        key,
        new IntlMessageFormat(dict[key] ?? dict.unknown ?? key, lang),
      );
    return String(messages.get(key)!.format(args));
  };
}
export type Translator = ReturnType<typeof format>;
export const I18n = createContext<{
  lang: string;
  t: Translator;
  messages: Messages;
}>(null!);
export const useI18n = () => useContext(I18n);
export function money(minor: string, lang: string) {
  const value = BigInt(minor);
  const result = new Intl.NumberFormat(lang, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
  });
  return result
    .formatToParts(value / 100n)
    .map((p) =>
      p.type === "fraction" ? String(value % 100n).padStart(2, "0") : p.value,
    )
    .join("");
}
