import { chunk, AssetError } from "../ui/chunks";
import { IntlMessageFormat } from "intl-messageformat";
import { createContext, useContext, useState, useEffect } from "react";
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
  let tag = value?.toLowerCase();
  while (tag) {
    const found = languages.find(
      (m) =>
        m.tag.toLowerCase() === tag ||
        m.aliases.some((a) => a.toLowerCase() === tag),
    );
    if (found) return found.tag;
    const sep = tag.lastIndexOf("-");
    if (sep < 0) break;
    tag = tag.slice(0, sep);
  }
  return undefined;
}
export const initial = () =>
  locale(new URLSearchParams(location.search).get("lang")) ||
  locale(cookie("portal_lang_" + location.port)) ||
  navigator.languages.map(locale).find(Boolean) ||
  "en";
export const meta = (tag: string) => languages.find((m) => m.tag === tag);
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
  const load = Object.hasOwn(modules, key) ? modules[key] : undefined;
  if (!load) return Promise.reject(new AssetError("locale"));
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = chunk("locale", lang + "-" + namespace, load).catch(
    (error) => {
      cache.delete(key);
      throw error;
    },
  );
  cache.set(key, pending);
  return pending;
}
export function usePack(lang: string, namespace: string) {
  const [result, set] = useState<{ messages?: Messages; error?: AssetError }>();
  useEffect(() => {
    let active = true;
    pack(lang, namespace).then(
      (messages) => {
        if (active) set({ messages });
      },
      (error) => {
        if (active) set({ error });
      },
    );
    return () => {
      active = false;
    };
  }, [lang, namespace]);
  if (result?.error) throw result.error;
  return result?.messages;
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
  const signed = BigInt(minor);
  const value = signed < 0n ? -signed : signed;
  const result = new Intl.NumberFormat(lang, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
  });
  return (
    (signed < 0n ? "−" : "") +
    result
      .formatToParts(value / 100n)
      .map((p) =>
        p.type === "fraction" ? String(value % 100n).padStart(2, "0") : p.value,
      )
      .join("")
  );
}
