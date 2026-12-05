import "./globals.css";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { readSession } from "../src/lib/auth";
import { GuildSwitcher } from "./guild-switcher";
import { ArtemisMark } from "./ui/artemis-mark";
import { MobileMenu, Nav } from "./ui/nav";
import { ThemeToggle, themeBootScript } from "./ui/theme-toggle";

export const metadata: Metadata = {
  title: { default: "Artemis", template: "%s · Artemis" },
  description: "Run your Discord server's events: signups, hosts, seating and attendance.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e7eaee" },
    { media: "(prefers-color-scheme: dark)", color: "#0d1725" },
  ],
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Pages that need a session still call requireSession() and redirect to
  // sign-in. Without one (the welcome page), the frame has no rail.
  const session = await readSession();
  if (!session) {
    return (
      <html lang="en" suppressHydrationWarning>
        <head>
          <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
        </head>
        <body>
          <main className="content bare">{children}</main>
        </body>
      </html>
    );
  }
  const switcher = (inputId: string) => (
    <GuildSwitcher guilds={session.guilds} activeGuildId={session.activeGuildId} inputId={inputId} />
  );
  const account = (
    <div className="account">
      <span>{session.username}</span>
      <a href="/api/auth/logout">Sign out</a>
    </div>
  );

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        <div className="shell">
          <aside className="rail" aria-label="Sidebar">
            <Link className="brand" href="/">
              <ArtemisMark />
              ARTEMIS
            </Link>
            {switcher("server-switch")}
            <Nav />
            <div className="rail-foot">
              <ThemeToggle />
              {account}
            </div>
          </aside>
          <div>
            <header className="topbar">
              <Link className="brand" href="/" aria-label="Artemis home">
                <ArtemisMark size={30} />
              </Link>
              {switcher("server-switch-mobile")}
              <MobileMenu>
                <ThemeToggle />
                {account}
              </MobileMenu>
            </header>
            <main className="content">{children}</main>
          </div>
        </div>
      </body>
    </html>
  );
}
