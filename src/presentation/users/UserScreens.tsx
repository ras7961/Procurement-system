"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { api, qs } from "@/presentation/shell/apiClient";
import { listOf } from "@/presentation/shell/data";
import { useResource } from "@/presentation/shell/useResource";
import { useSession } from "@/presentation/shell/useSession";
import { Alert, Btn, ConfirmDialog, Empty, Field, Loading, Page, Pager, StatusBadge, Table, inputStyle, td, when } from "@/presentation/shell/ui";
import { canEditProfile, canManage, canResetPassword, CREATABLE_ROLES, createUserProblems, NEXT_STATUSES, profileChanges, profileProblems, USER_STATUSES, type CreateUserForm, type ProfileForm, type UserDto } from "./userView";

const PAGE = 20;
const Gate = ({ state }: { state: { kind: string; message?: string } }) => (
  <>
    {state.kind === "loading" && <Loading>Loading…</Loading>}
    {state.kind === "signedOut" && <Alert kind="error">Please <Link href="/login?next=/users">sign in</Link> to continue.</Alert>}
    {state.kind === "forbidden" && <Alert kind="error">This is not available to you.</Alert>}
    {state.kind === "error" && <Alert kind="error">{state.message}</Alert>}
  </>
);

/** User Management (SRS 3.2, Administrator): search, approve / reject Pending accounts, activate, deactivate, suspend, and create accounts with an existing role. */
export function UserManagementPage() {
  const me = useSession();
  const [status, setStatus] = useState("");
  const [roleName, setRoleName] = useState("");
  const [search, setSearch] = useState("");
  const [skip, setSkip] = useState(0);
  const { state, reload } = useResource(() => api<unknown>("GET", `/api/users${qs({ status, roleName, search: search.trim(), limit: PAGE, skip })}`), [status, roleName, search, skip]);
  const [pending, setPending] = useState<{ user: UserDto; to: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [editing, setEditing] = useState<{ user: UserDto; form: ProfileForm } | null>(null);
  const [editErrors, setEditErrors] = useState<ReturnType<typeof profileProblems>>({});
  const [resetting, setResetting] = useState<UserDto | null>(null);
  const [temporary, setTemporary] = useState<{ name: string; password: string } | null>(null);
  const saveProfile = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !editing) return;
    const p = profileProblems(editing.form); setEditErrors(p);
    if (Object.keys(p).length > 0) return;
    const changes = profileChanges({ fullName: editing.user.fullName, email: editing.user.email }, editing.form);
    if (changes === null) { setEditing(null); return; }
    setBusy(true);
    void api("PATCH", `/api/users/${encodeURIComponent(editing.user.userId)}`, changes).then((r) => { done(r); if (r.ok) setEditing(null); });
  };
  const reset = () => {
    if (busy || !resetting) return;
    setBusy(true);
    void api<{ temporaryPassword: string }>("POST", `/api/users/${encodeURIComponent(resetting.userId)}/password-reset`, {}).then((r) => {
      const name = resetting.fullName;
      done(r);
      setResetting(null);
      if (r.ok) setTemporary({ name, password: r.data.temporaryPassword });
    });
  };
  const [f, setF] = useState<CreateUserForm>({ fullName: "", email: "", password: "", roleName: "" });
  const [errors, setErrors] = useState<ReturnType<typeof createUserProblems>>({});
  const done = (r: { ok: boolean; message: string }) => { setBusy(false); setPending(null); setMessage({ kind: r.ok ? "success" : "error", text: r.message }); if (r.ok) reload(); };
  const change = () => { if (busy || !pending) return; setBusy(true); void api("PATCH", `/api/users/${encodeURIComponent(pending.user.userId)}/status`, { status: pending.to }).then(done); };
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = createUserProblems(f); setErrors(p);
    if (Object.keys(p).length > 0) return;
    setBusy(true);
    void api("POST", "/api/users", { fullName: f.fullName.trim(), email: f.email.trim(), password: f.password, roleName: f.roleName }).then((r) => { done(r); if (r.ok) setF({ fullName: "", email: "", password: "", roleName: "" }); });
  };
  return (
    <Page title="User management" intro="Approve supplier registrations, manage account status and create accounts. Roles are fixed; see Roles for what each may do.">
      <p><Link href="/roles">View roles and permissions</Link></p>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <Field label="Status" id="ustatus"><select id="ustatus" value={status} onChange={(e) => { setStatus(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option>{USER_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Role" id="urole"><select id="urole" value={roleName} onChange={(e) => { setRoleName(e.target.value); setSkip(0); }} style={inputStyle}><option value="">All</option>{["Administrator", ...CREATABLE_ROLES].map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Search name or email" id="usearch"><input id="usearch" type="search" value={search} onChange={(e) => { setSearch(e.target.value); setSkip(0); }} style={inputStyle} /></Field>
      </div>
      <Gate state={state} />
      {message && <Alert kind={message.kind}>{message.text}</Alert>}
      {temporary && (
        <section className="card" aria-label="Temporary password" aria-live="polite">
          <h2 style={{ marginTop: 0 }}>Temporary password for {temporary.name}</h2>
          <p><code style={{ fontSize: 20, letterSpacing: 1 }}>{temporary.password}</code></p>
          <p><small>Shown only once and not stored in readable form. Give it to the person directly or by a trusted channel. They must choose a new password when they sign in, and all their current sessions have ended.</small></p>
          <Btn onClick={() => setTemporary(null)}>I have passed it on, hide it</Btn>
        </section>
      )}
      {editing && (
        <form onSubmit={saveProfile} noValidate className="card" style={{ maxWidth: 480 }} aria-label="Edit account">
          <h2 style={{ marginTop: 0 }}>Edit {editing.user.fullName}</h2>
          <Field label="Full name" id="efn" required error={editErrors.fullName}><input id="efn" value={editing.form.fullName} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, fullName: e.target.value } })} style={inputStyle} /></Field>
          <Field label="Email" id="eem" required error={editErrors.email} hint="This is the address the person signs in with."><input id="eem" type="email" value={editing.form.email} onChange={(e) => setEditing({ ...editing, form: { ...editing.form, email: e.target.value } })} style={inputStyle} /></Field>
          <div style={{ display: "flex", gap: 8 }}><Btn type="submit" kind="primary" disabled={busy}>Save</Btn><Btn onClick={() => { setEditing(null); setEditErrors({}); }}>Cancel</Btn></div>
        </form>
      )}
      {state.kind === "ready" && (() => {
        const rows = listOf<UserDto>(state.data, "users");
        return (
          <>
            {rows.length === 0 ? <Empty>No accounts match.</Empty> : (
              <Table caption="Accounts" head={["Name", "Email", "Role", "Status", "Created", "Actions"]}>
                {rows.map((u) => (
                  <tr key={u.userId}>
                    <td style={td}>{u.fullName}{u.userId === me?.userId ? " (you)" : ""}</td><td style={td}>{u.email}</td><td style={td}>{u.roleName}</td><td style={td}><StatusBadge status={u.status} /></td><td style={td}>{when(u.createdAt)}</td>
                    <td style={td}><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{canManage(u, me?.userId, u.userId) && (NEXT_STATUSES[u.status] ?? []).map((n) => <Btn key={n.to} kind={n.to === "Active" ? "primary" : "default"} disabled={busy} onClick={() => setPending({ user: u, to: n.to, label: n.label })}>{n.label}</Btn>)}{canEditProfile(u, me?.userId, u.userId) && <Btn onClick={() => { setEditing({ user: u, form: { fullName: u.fullName, email: u.email } }); setEditErrors({}); setMessage(null); }}>Edit</Btn>}{canResetPassword(u, me?.userId, u.userId) && <Btn onClick={() => { setResetting(u); setMessage(null); }}>Reset password</Btn>}</div></td>
                  </tr>
                ))}
              </Table>
            )}
            <Pager skip={skip} limit={PAGE} count={rows.length} onSkip={setSkip} />
          </>
        );
      })()}
      {pending && <ConfirmDialog title={`${pending.label} ${pending.user.fullName}?`} body={`The account becomes ${pending.to}. ${pending.to === "Active" ? "The person will be able to sign in." : "The person will not be able to sign in."}`} confirmLabel={pending.label} busy={busy} onCancel={() => setPending(null)} onConfirm={change} />}
      {resetting && <ConfirmDialog title={`Reset the password of ${resetting.fullName}?`} body="A one-time temporary password will be created and shown to you once. The person's current password stops working, their current sessions end, and they must choose a new password at their next sign-in." confirmLabel="Reset password" busy={busy} onConfirm={reset} onCancel={() => setResetting(null)} />}
      <form onSubmit={create} noValidate style={{ maxWidth: 480, marginTop: 24 }} aria-label="Create account">
        <h2>Create an account</h2>
        <Field label="Full name" id="cfn" required error={errors.fullName}><input id="cfn" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} style={inputStyle} /></Field>
        <Field label="Email" id="cem" required error={errors.email}><input id="cem" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} style={inputStyle} /></Field>
        <Field label="Initial password" id="cpw" required error={errors.password} hint="At least 8 characters. Share it securely; the person should change it."><input id="cpw" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} style={inputStyle} /></Field>
        <Field label="Role" id="crl" required error={errors.roleName}><select id="crl" value={f.roleName} onChange={(e) => setF({ ...f, roleName: e.target.value })} style={inputStyle}><option value="">Choose…</option>{CREATABLE_ROLES.map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Btn type="submit" kind="primary" disabled={busy}>Create account</Btn>
      </form>
    </Page>
  );
}

/** Role management: read-only. The four roles and their permissions are fixed by the approved policy; this screen only shows them. */
export function RolesPage() {
  const { state } = useResource(() => api<unknown>("GET", "/api/roles"), []);
  return (
    <Page title="Roles and permissions" intro="Read-only. Roles and permissions are fixed by the approved policy and are not editable here.">
      <p><Link href="/users">Back to user management</Link></p>
      <Gate state={state} />
      {state.kind === "ready" && listOf<{ roleName: string; description: string; permissions: string[] }>(state.data, "roles").map((r) => (
        <section key={r.roleName} style={{ border: "1px solid #d1d5db", borderRadius: 8, padding: 12, margin: "12px 0" }} aria-label={r.roleName}>
          <h2 style={{ marginTop: 0, fontSize: 18 }}>{r.roleName}</h2><p>{r.description}</p>
          <p style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{r.permissions.map((p) => <code key={p} style={{ border: "1px solid #d1d5db", borderRadius: 4, padding: "0 6px" }}>{p}</code>)}</p>
        </section>
      ))}
    </Page>
  );
}
