import { ArrowRight, LogIn, Plus } from "lucide-react";
import { readSession } from "../../src/lib/auth";
import { ArtemisMark } from "../ui/artemis-mark";

export const metadata = { title: "Welcome" };

// First run: someone signed in with Discord but has no server that uses
// Artemis (or no staff role in one). /api/auth/add (B01) runs the
// "Add Artemis to a server" flow.
export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  const session = await readSession();
  const noAccess = reason === "no-access";

  return (
    <div className="welcome">
      <header className="welcome-brand">
        <ArtemisMark size={40} />
        <span>ARTEMIS</span>
      </header>

      <section className="welcome-hero">
        <h1>Run your server&apos;s events, from posting to who showed up.</h1>
        <p>
          Artemis posts events in Discord, takes signups there, seats people with hosts, and keeps attendance. This
          site is where organizers set it up and run event night.
        </p>
      </section>

      {noAccess ? (
        <div className="notice" data-tone="info" role="status">
          <p>
            <strong>Discord sign-in worked, but there&apos;s nothing to open yet.</strong> None of your servers use
            Artemis, or you don&apos;t have a staff role in one that does. Add Artemis to a server you manage, or ask
            that server&apos;s admin for a staff role.
          </p>
        </div>
      ) : null}

      <ol className="welcome-steps">
        <li>
          <span className="step-no" aria-hidden>
            1
          </span>
          <div>
            <h2>Add Artemis to a server</h2>
            <p>You need Manage Server in that server. Discord asks you to pick the server and confirm what Artemis can do.</p>
            <a className="button" href="/api/auth/add">
              <Plus size={16} aria-hidden />
              Add Artemis to a server
            </a>
          </div>
        </li>
        <li>
          <span className="step-no" aria-hidden>
            2
          </span>
          <div>
            <h2>Sign in again</h2>
            <p>So Artemis sees the new server. Then open Settings: its setup check says what, if anything, to fix.</p>
            <a className="button secondary" href="/api/auth/login">
              <LogIn size={16} aria-hidden />
              Sign in with Discord
            </a>
          </div>
        </li>
        <li>
          <span className="step-no" aria-hidden>
            3
          </span>
          <div>
            <h2>Post your first event</h2>
            <p>
              Create it here or with <code>/event</code> in Discord, then post it. People sign up from the post.
            </p>
          </div>
        </li>
      </ol>

      {session ? (
        <p className="welcome-foot">
          <a href="/">
            Go to your dashboard <ArrowRight size={14} aria-hidden />
          </a>
        </p>
      ) : null}
    </div>
  );
}
