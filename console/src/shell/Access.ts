import { createContext, useContext } from "react";
import type { Account } from "../models";
import { canVisit, capability } from "./domains";

export const Access = createContext<Account | undefined>(undefined);
export function useAccess() {
  const me = useContext(Access);
  return {
    me,
    can: (p: string) => capability(me, p),
    canOpen: (k: string) => canVisit(me, k),
  };
}
