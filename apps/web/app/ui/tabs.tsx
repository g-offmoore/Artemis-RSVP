"use client";

import { useEffect, useRef, useState } from "react";

export type TabSpec = { id: string; label: string; count?: number; content: React.ReactNode };

/**
 * Work areas of one page. Every panel stays mounted (hidden, not removed) so a
 * half-filled form survives a tab switch. The hash (#attendance) deep-links.
 */
export function Tabs({ tabs, label }: { tabs: TabSpec[]; label: string }) {
  const ids = tabs.map((t) => t.id).join(",");
  const [active, setActive] = useState(tabs[0]?.id);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const known = ids.split(",");
    const sync = (scroll: boolean) => {
      const hash = window.location.hash.slice(1);
      if (!known.includes(hash)) return;
      setActive(hash);
      if (scroll) listRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    };
    sync(false);
    const onHash = () => sync(true);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [ids]);

  function select(id: string, focus = false) {
    setActive(id);
    window.history.replaceState(null, "", `#${id}`);
    if (focus) document.getElementById(`tab-${id}`)?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const index = tabs.findIndex((t) => t.id === active);
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      event.preventDefault();
      select(tabs[(index + step + tabs.length) % tabs.length].id, true);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      select(tabs[event.key === "Home" ? 0 : tabs.length - 1].id, true);
    }
  }

  return (
    <>
      <div className="tabs" role="tablist" aria-label={label} ref={listRef} onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={`tab-${tab.id}`}
            className="tab"
            role="tab"
            type="button"
            aria-selected={tab.id === active}
            aria-controls={`panel-${tab.id}`}
            tabIndex={tab.id === active ? 0 : -1}
            onClick={() => select(tab.id)}
          >
            {tab.label}
            {tab.count !== undefined ? <span className="count">{tab.count}</span> : null}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <section
          key={tab.id}
          id={`panel-${tab.id}`}
          className="tab-panel"
          role="tabpanel"
          aria-labelledby={`tab-${tab.id}`}
          hidden={tab.id !== active}
        >
          {tab.content}
        </section>
      ))}
    </>
  );
}
