import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

/**
 * Shared presentation primitives. Appearance lives in src/app/globals.css (design tokens + component classes);
 * these components only choose the right class. The style-object exports below are kept for the existing screens
 * and now resolve to the same CSS variables, so a theme change happens in one place.
 */
export const colors = { border: "var(--border)", muted: "var(--muted)", danger: "var(--danger)", ok: "var(--ok)", accent: "var(--primary)" };
export const card: CSSProperties = { border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 16, background: "var(--surface)", boxShadow: "var(--shadow-sm)" };
/** Cell and control looks come from the element rules in globals.css; these stay empty so inline styles never override them. */
export const th: CSSProperties = {};
export const td: CSSProperties = {};
export const inputStyle: CSSProperties = {};

export function Page({ title, intro, children, actions }: { title: string; intro?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <main className="page">
      <div className="page-head">
        <div><h1>{title}</h1>{intro && <p className="page-intro">{intro}</p>}</div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
      {children}
    </main>
  );
}

export function Alert({ kind, children }: { kind: "error" | "success" | "info"; children: ReactNode }) {
  return <p role={kind === "error" ? "alert" : "status"} className={`alert alert-${kind}`}>{children}</p>;
}

/** The one loading indicator (screen readers get the status text). */
export function Loading({ children = "Loading…" }: { children?: ReactNode }) {
  return <p role="status" className="loading">{children}</p>;
}

/** The one empty state. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Btn({ children, onClick, type = "button", disabled, kind = "default", title }: { children: ReactNode; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean; kind?: "default" | "primary" | "danger"; title?: string }) {
  return <button type={type} onClick={onClick} disabled={disabled} title={title} className={kind === "default" ? "btn" : `btn btn-${kind}`}>{children}</button>;
}

export function Field({ label, id, error, hint, required, children }: { label: string; id: string; error?: string | null; hint?: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">{label}{required && <span className="field-required" aria-hidden="true"> *</span>}</label>
      {children}
      {hint && <small id={`${id}-hint`} className="field-hint">{hint}</small>}
      {error && <small id={`${id}-error`} role="alert" className="field-error">{error}</small>}
    </div>
  );
}

const BADGE_KIND: Record<string, "ok" | "warn" | "danger" | "info" | "neutral"> = {
  Published: "ok", Active: "ok", Verified: "ok", Approved: "ok", Accepted: "ok", Compliant: "ok",
  Completed: "info", Awarded: "info", Open: "info", Submitted: "warn",
  Pending: "warn", PendingApproval: "warn", Suspended: "warn", ReturnedForReevaluation: "warn", "In Progress": "warn",
  Cancelled: "danger", Rejected: "danger", Terminated: "danger", NonCompliant: "danger", Inactive: "danger",
  Draft: "neutral", Closed: "neutral", Withdrawn: "neutral", Superseded: "neutral",
};
export function StatusBadge({ status }: { status: string }) {
  const kind = BADGE_KIND[status] ?? "neutral";
  return <span className={kind === "neutral" ? "badge" : `badge badge-${kind}`}>{status}</span>;
}

export function Table({ caption, head, children }: { caption: string; head: string[]; children?: ReactNode }) {
  return (
    <div className="table-wrap">
      <table>
        <caption>{caption}</caption>
        <thead><tr>{head.map((h, i) => <th key={`${h}-${i}`} scope="col">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Confirmation for consequential actions: a modal dialog with Cancel as the first control. */
/**
 * Confirmation dialog. Stage 25: it is modal, so it also behaves like one for keyboard users: focus moves into the dialog when it opens
 * (on Cancel, the safe choice), Tab and Shift+Tab stay inside it, Escape cancels (unless a request is running), and focus returns to
 * the control that opened it when it closes.
 */
export function ConfirmDialog({ title, body, confirmLabel, busy, onConfirm, onCancel, children }: { title: string; body: string; confirmLabel: string; busy?: boolean; onConfirm: () => void; onCancel: () => void; children?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef({ busy, onCancel });
  useEffect(() => { latest.current = { busy, onCancel }; });
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(root.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])") ?? []);
    (root.current?.querySelector<HTMLElement>(".dialog-actions button") ?? focusable()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { if (!latest.current.busy) { e.preventDefault(); latest.current.onCancel(); } return; }
      if (e.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1], active = document.activeElement;
      if (!root.current?.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); if (opener && document.contains(opener)) opener.focus(); };
  }, []);
  return (
    <div ref={root} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" className="dialog-backdrop">
      <div className="dialog">
        <h2 id="confirm-title">{title}</h2>
        <p>{body}</p>
        {children}
        <div className="dialog-actions"><Btn onClick={onCancel} disabled={busy}>Cancel</Btn><Btn kind="danger" onClick={onConfirm} disabled={busy}>{busy ? "Working…" : confirmLabel}</Btn></div>
      </div>
    </div>
  );
}

export function Pager({ skip, limit, count, onSkip, busy }: { skip: number; limit: number; count: number; onSkip: (skip: number) => void; busy?: boolean }) {
  return (
    <nav aria-label="Pagination" className="pager">
      <Btn onClick={() => onSkip(Math.max(0, skip - limit))} disabled={busy || skip === 0}>Previous</Btn>
      <span>Showing {count === 0 ? 0 : skip + 1}–{skip + count}</span>
      <Btn onClick={() => onSkip(skip + limit)} disabled={busy || count < limit}>Next</Btn>
    </nav>
  );
}

export const money = (n: unknown) => (typeof n === "number" ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "");
export const when = (iso: unknown) => (typeof iso === "string" && iso !== "" && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString() : "");
