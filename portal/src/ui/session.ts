import { createContext, useContext } from "react";
import type { Site, Profile } from "../client/types";
export const Store = createContext<{
  site: Site;
  profile: Profile | null;
  theme: string;
  toggle: () => void;
  session: (v: Profile | null) => void;
  select: (lang: string) => Promise<void>;
  cart: () => void;
}>(null!);
export const usePortal = () => useContext(Store);
