import Link from "next/link";
import { navFor } from "./navigation";

export type Session = { kind: "loading" } | { kind: "signedOut" } | { kind: "signedIn"; fullName: string; roleName: string; mustChangePassword?: boolean };

/** True when the nav item should be marked as the current page: the exact path, or a section it owns (/tenders/abc under /tenders). */
export function isCurrent(href: string, pathname: string | undefined): boolean {
  if (!pathname) return false;
  return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
}

/** The page header as a pure function of the session: navigation depends on the role; signed-out visitors only see the sign-in links. */
export function AppHeaderView({ session, onLogout, busy, bell, pathname }: { session: Session; onLogout: () => void; busy: boolean; bell?: React.ReactNode; pathname?: string }) {
  const items = session.kind === "signedIn" ? navFor(session.roleName) : [];
  // Only the most specific match is "current" (/tenders/new must not also light up /tenders).
  const current = items.filter((i) => isCurrent(i.href, pathname)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <header className={session.kind === "signedOut" ? "app-header signed-out" : "app-header"}>
      <nav aria-label="Main" className="app-nav">
        <Link href="/" className="app-brand">{session.kind === "signedOut" ? <>AI-Assisted <span className="brand-accent">Procurement</span> System</> : <>AI <span className="brand-accent">Procurement</span></>}</Link>
        {session.kind === "signedOut" && <Link href="/public" className="nav-link" aria-current={pathname === "/public" ? "page" : undefined}>Public tenders</Link>}
        {items.map((i) => <Link key={i.href} href={i.href} className="nav-link" aria-current={i.href === current ? "page" : undefined}>{i.label}</Link>)}
      </nav>
      <div className="app-user">
        {session.kind === "signedIn" && <>{bell}<span className="app-user-name">{session.fullName} ({session.roleName})</span><Link href="/account/password" className="nav-link" aria-current={pathname === "/account/password" ? "page" : undefined}>Change password</Link><button type="button" className="btn" onClick={onLogout} disabled={busy}>Sign out</button></>}
        {session.kind === "signedOut" && <><Link href="/login" className="nav-link" aria-current={pathname === "/login" ? "page" : undefined}>Sign in</Link><Link href="/register" className="nav-link" aria-current={pathname === "/register" ? "page" : undefined}>Register as supplier</Link></>}
      </div>
    </header>
  );
}
