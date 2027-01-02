import { Button as B } from "../ui/button";
import { More } from "../ui/More";
import type { NodeRow, Group } from "./data";
import { forms, type Form } from "../forms-model";
import type { Row } from "../models";
import { txt } from "../locale";
export function NodeActions({
  n,
  edit,
  show,
  groups,
}: {
  groups: Group[];
  n: NodeRow;
  edit: (f: Form) => void;
  show: (r: Row) => void;
}) {
  return (
    <div className="nx-flow">
      <B variant="ghost" onClick={() => show(n)}>
        {txt("就绪详情", "Readiness")}
      </B>
      <B
        variant="outline"
        onClick={() =>
          edit({
            title: "修改节点",
            path: "/nodes/" + n.id,
            method: "PATCH",
            nodeGroups: groups,
            values: {
              node_group_ids: n.groups.map((g) => g.id),
              name: n.name,
              address: n.address,
              port: n.port,
              region_code: n.region_code,
              grp: n.grp,
              enabled: n.enabled,
              machine: n.machine || "",
              host: n.host || "",
              service: n.service || "",
              routes: n.routes,
            },
          })
        }
      >
        编辑
      </B>
      <More title={n.name}>
        {n.enabled && !n.revoked && n.host && (
          <B
            onClick={() =>
              edit({
                ...forms.releases,
                path: "/nodes/" + n.id + "/deploy-preview",
              })
            }
          >
            发布
          </B>
        )}
        {["rotate-key", "revoke"].map((k) => (
          <B
            key={k}
            variant="ghost"
            onClick={() =>
              edit({
                title: k === "revoke" ? "确认撤销凭据" : "确认轮换密钥",
                path: "/nodes/" + n.id + "/" + k,
                values: {},
              })
            }
          >
            {k === "revoke" ? "撤销" : "轮换"}
          </B>
        ))}
      </More>
    </div>
  );
}
