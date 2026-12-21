"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api } from "@/presentation/shell/apiClient";
import { Alert, Btn, Field, inputStyle, Page } from "@/presentation/shell/ui";
import { changePasswordProblems, loginProblems, registerProblems, safeNext, type ChangePasswordForm, type LoginForm, type RegisterForm } from "./authRules";

/** Login screen (SRS Figure 23). The token stays in the HttpOnly cookie the API sets; this page never sees it. */
export function LoginPage() {
  const [f, setF] = useState<LoginForm>({ email: "", password: "" });
  const [errors, setErrors] = useState<ReturnType<typeof loginProblems>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Stage 20: a protected page sends an expired session here with ?next=..., so say why instead of showing a bare form.
  const [redirected] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("next") !== null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = loginProblems(f); setErrors(p); setMessage(null);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("POST", "/api/auth/login", { email: f.email.trim(), password: f.password }).then((r) => {
      if (r.ok) window.location.replace(safeNext(new URLSearchParams(window.location.search).get("next")));
      else { setMessage(r.message); setBusy(false); }
    });
  };
  return (
    <Page title="Sign in" intro="Use the account issued to you.">
      <div className="auth-layout">
        <div className="auth-main">
          <form onSubmit={submit} noValidate className="card auth-card">
            <Field label="Email" id="email" required error={errors.email}><input id="email" type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} style={inputStyle} aria-invalid={errors.email ? true : undefined} /></Field>
            <Field label="Password" id="password" required error={errors.password}><input id="password" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} style={inputStyle} aria-invalid={errors.password ? true : undefined} /></Field>
            {redirected && !message && <Alert kind="info">Your session has ended (after an hour without activity, or after 8 hours in total). Please sign in again to continue.</Alert>}
            {message && <Alert kind="error">{message}</Alert>}
            <Btn type="submit" kind="primary" disabled={busy}>{busy ? "Signing inâ€¦" : "Sign in"}</Btn>
          </form>
          <p>New supplier? <Link href="/register">Register your company account</Link>.</p>
        </div>
        <aside className="card auth-demo-note" aria-label="Demo accounts">
          <h2>Demo accounts</h2>
          <p>To use DEMO ACCOUNTS, sign in with any of these emails:</p>
          <ul>
            <li><code>admin@demo.test</code></li>
            <li><code>broker1@demo.test</code></li>
            <li><code>supplier1@demo.test</code></li>
            <li><code>committee1@demo.test</code></li>
          </ul>
          <p>Password for all: <code>1a2b3c4d5e6f7g8h9i0j1k2l3m4n5o6p7q8r9s0t1u2v3w4x5y6z7</code></p>
        </aside>
      </div>
    </Page>
  );
}

/** Supplier sign-up (SRS Figure 24). The API always creates a Pending Supplier account: nothing here can choose a role or status. */
export function RegisterPage() {
  const [f, setF] = useState<RegisterForm>({ fullName: "", email: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<ReturnType<typeof registerProblems>>({});
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = registerProblems(f); setErrors(p); setMessage(null);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("POST", "/api/auth/register", { fullName: f.fullName.trim(), email: f.email.trim(), password: f.password }).then((r) => {
      setBusy(false);
      if (r.ok) { setMessage({ kind: "success", text: r.message }); setF({ fullName: "", email: "", password: "", confirm: "" }); }
      else setMessage({ kind: "error", text: r.message });
    });
  };
  return (
    <Page title="Register as a supplier" intro="Your account is reviewed by an administrator before you can sign in.">
      <form onSubmit={submit} noValidate className="card auth-card" style={{ maxWidth: 420 }}>
        <Field label="Full name" id="fullName" required error={errors.fullName}><input id="fullName" autoComplete="name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} style={inputStyle} /></Field>
        <Field label="Email" id="email" required error={errors.email}><input id="email" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} style={inputStyle} /></Field>
        <Field label="Password" id="password" required error={errors.password} hint="At least 8 characters."><input id="password" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} style={inputStyle} /></Field>
        <Field label="Confirm password" id="confirm" required error={errors.confirm}><input id="confirm" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} style={inputStyle} /></Field>
        {message && <Alert kind={message.kind}>{message.text}</Alert>}
        <Btn type="submit" kind="primary" disabled={busy}>{busy ? "Sendingâ€¦" : "Register"}</Btn>
      </form>
      <p>Already registered? <Link href="/login">Sign in</Link>.</p>
    </Page>
  );
}

/**
 * Change your own password (Stage 11). Also where an account with an administrator-set temporary password is sent first. On success the server
 * ends the account's other sessions and issues a fresh one for this browser; the new password is never kept in the page after submit.
 */
export function ChangePasswordPage() {
  const [f, setF] = useState<ChangePasswordForm>({ current: "", next: "", confirm: "" });
  const [errors, setErrors] = useState<ReturnType<typeof changePasswordProblems>>({});
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = changePasswordProblems(f); setErrors(p); setMessage(null);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("POST", "/api/auth/password", { currentPassword: f.current, newPassword: f.next }).then((r) => {
      setBusy(false);
      if (r.ok) { setF({ current: "", next: "", confirm: "" }); setMessage({ kind: "success", text: r.message }); window.setTimeout(() => window.location.replace("/dashboard"), 1500); }
      else setMessage({ kind: "error", text: r.message });
    });
  };
  return (
    <Page title="Change password" intro="Choose a new password. Your other sessions will be signed out.">
      <form onSubmit={submit} noValidate className="card auth-card" style={{ maxWidth: 420 }} aria-label="Change password">
        <Field label="Current password" id="cpcur" required error={errors.current} hint="If an administrator reset your password, enter the temporary password."><input id="cpcur" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} style={inputStyle} /></Field>
        <Field label="New password" id="cpnew" required error={errors.next} hint="At least 8 characters. A long passphrase is best."><input id="cpnew" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} style={inputStyle} /></Field>
        <Field label="Confirm new password" id="cpcon" required error={errors.confirm}><input id="cpcon" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} style={inputStyle} /></Field>
        {message && <Alert kind={message.kind}>{message.text}</Alert>}
        <Btn type="submit" kind="primary" disabled={busy}>{busy ? "Savingâ€¦" : "Change password"}</Btn>
      </form>
    </Page>
  );
}

