import { Suspense } from "react";
import { Bell } from "lucide-react";
import { useInbox } from "../hooks/inbox";
import { ChunkBoundary, Namespace, page, Loading, Problem } from "./Boundary";
import "./bell.css";
export function BellCount() {
  const { data } = useInbox("all", 0, 5);
  return (
    <>
      <Bell />
      {!!data?.unread && (
        <b className="bell-count">{data.unread > 99 ? "99+" : data.unread}</b>
      )}
    </>
  );
}

const List = page("Inbox", async () => ({
  default: (await import("../account/Inbox")).Recent,
}));
export function Recent({ close }: { close: () => void }) {
  return (
    <ChunkBoundary fallback={(retry) => <Problem retry={retry} />}>
      <Suspense fallback={<Loading />}>
        <Namespace name="inbox">
          <List close={close} />
        </Namespace>
      </Suspense>
    </ChunkBoundary>
  );
}
