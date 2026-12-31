import { useState, useEffect, useRef, useLayoutEffect } from "react";
import type { Snapshot } from "./telemetry";
import { Atlas } from "./monitor/map/Atlas";
import { RegionalList } from "./monitor/map/RegionalList";
import { groupHosts } from "./monitor/map/groups";
import "./monitor/map/map.css";

export default function World({ hosts }: { hosts: Snapshot[] }) {
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (location.hash === "#map")
      section.current?.scrollIntoView({ block: "start" });
  }, []);
  const [choice, choose] = useState("");
  const groups = groupHosts(hosts);
  const selected = groups.find((g) => g.id === choice);
  useEffect(() => {
    if (!selected && choice) choose("");
  }, [selected, choice]);
  const toggle = (id: string) => choose(id === choice ? "" : id);
  return (
    <section className="map-shell atlas" ref={section} id="map">
      <Atlas groups={groups} selected={selected} toggle={toggle} />
      <RegionalList
        groups={groups}
        selected={selected}
        toggle={toggle}
        hosts={hosts}
      />
    </section>
  );
}
