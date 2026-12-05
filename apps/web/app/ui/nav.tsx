"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  CalendarRange,
  LayoutTemplate,
  ListChecks,
  RefreshCw,
  Repeat,
  Settings2,
  Sun,
  UsersRound,
} from "lucide-react";

const GROUPS = [
  {
    label: "Run events",
    links: [
      { href: "/", label: "Today", icon: Sun, match: (p: string) => p === "/" },
      { href: "/events", label: "Events", icon: CalendarDays, match: (p: string) => p.startsWith("/events") },
      { href: "/calendar", label: "Calendar", icon: CalendarRange, match: (p: string) => p.startsWith("/calendar") },
      { href: "/series", label: "Series", icon: Repeat, match: (p: string) => p.startsWith("/series") },
      { href: "/templates", label: "Templates", icon: LayoutTemplate, match: (p: string) => p.startsWith("/templates") },
      { href: "/ambassadors", label: "Hosts", icon: UsersRound, match: (p: string) => p.startsWith("/ambassadors") },
    ],
  },
  {
    label: "Server",
    links: [
      { href: "/setup", label: "Setup", icon: ListChecks, match: (p: string) => p.startsWith("/setup") },
      { href: "/settings", label: "Settings", icon: Settings2, match: (p: string) => p.startsWith("/settings") },
      { href: "/discord-sync", label: "Discord sync", icon: RefreshCw, match: (p: string) => p.startsWith("/discord-sync") },
    ],
  },
];

export function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? "/";
  return (
    <nav className="nav" aria-label="Primary">
      {GROUPS.map((group) => (
        <div className="nav-group" key={group.label}>
          <span className="nav-group-label">{group.label}</span>
          {group.links.map(({ href, label, icon: Icon, match }) => (
            <Link
              key={href}
              href={href}
              className="nav-link"
              aria-current={match(pathname) ? "page" : undefined}
              onClick={onNavigate}
            >
              <Icon size={18} aria-hidden />
              {label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function MobileMenu({ children }: { children: React.ReactNode }) {
  return (
    <details className="mobile-menu">
      <summary>Menu</summary>
      <div className="mobile-sheet">
        <Nav
          onNavigate={() => {
            document.querySelector<HTMLDetailsElement>(".mobile-menu")?.removeAttribute("open");
          }}
        />
        {children}
      </div>
    </details>
  );
}
