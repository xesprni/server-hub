import { txt as t } from "../../locale";
import { Button } from "../../ui/button";
import { problem, type Layout } from "./schema";

export function Issues({
  layout,
  jump,
}: {
  layout?: Layout;
  jump?: (id: string) => void;
}) {
  if (!layout) return null;
  const name = (id: string) => layout.groups.find((g) => g.id === id)?.name;
  return (
    <>
      {layout.errors.map((issue, index) => {
        const label = name(issue.group);
        const field = (
          {
            "probe-timeout": "timeoutMs",
            "whole-seconds": "timeoutMs",
            "probe-url": "url",
            "probe-interval": "intervalSeconds",
            "probe-tolerance": "toleranceMs",
          } as Record<string, string>
        )[issue.code];
        return (
          <div className="rt-alert rt-bar" key={index}>
            <span>
              {[
                label,
                problem(issue.code),
                issue.path
                  ?.map((id) => name(id) || t("未知组", "Unknown group"))
                  .join(" → "),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {jump && label && (
              <Button
                variant="outline"
                onClick={() => {
                  jump(issue.group);
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => {
                      const node =
                        (field
                          ? document.querySelector<HTMLElement>(
                              '.pg-body [data-field="' +
                                field +
                                '"]:not(:disabled)',
                            )
                          : null) ??
                        document.querySelector<HTMLElement>(".pg-body h2");
                      node?.focus({ preventScroll: true });
                      node?.scrollIntoView({
                        block: "center",
                        behavior: "instant",
                      });
                    }),
                  );
                }}
              >
                {t("定位策略组", "Go to group")}
              </Button>
            )}
          </div>
        );
      })}
    </>
  );
}
