import type { ReactNode } from "react";
import { txt as t } from "../locale";
import { Dialog } from "../ui/controls";
import { Button } from "../ui/button";
import { RoutingContext, useRoutingLocation } from "./useHistoryNavigation";

export function HistoryNavigation({ children }: { children: ReactNode }) {
  const nav = useRoutingLocation();
  return (
    <RoutingContext.Provider value={nav}>
      {children}
      {nav.pending && (
        <Dialog
          title={t("有未保存更改", "Unsaved changes")}
          close={() => nav.finish(false)}
        >
          <section className="dialog rt-stack rt-leave">
            <h2>{t("有未保存更改", "Unsaved changes")}</h2>
            <p>
              {t(
                "更改仅留在本页，切换后会丢失。校验不会保存方案。",
                "Your changes are only on this page. Switching will discard them. Validation does not save your plan.",
              )}
            </p>
            {nav.traversing && (
              <p>
                {t(
                  "地址栏已指向目标页，继续编辑将返回当前地址。",
                  "The address bar shows the destination. Keep editing to restore the current address.",
                )}
              </p>
            )}
            <div className="rt-actions">
              <Button autoFocus onClick={() => nav.finish(false)}>
                {t("继续编辑", "Keep editing")}
              </Button>
              <Button variant="destructive" onClick={() => nav.finish(true)}>
                {t("放弃更改并切换", "Discard changes and switch")}
              </Button>
            </div>
          </section>
        </Dialog>
      )}
    </RoutingContext.Provider>
  );
}
