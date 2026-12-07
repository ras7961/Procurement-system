/** Pure helpers for the user-management screens. */
export interface UserDto { userId: string; fullName: string; email: string; roleId: string; roleName: string; status: string; createdAt: string }
export const USER_STATUSES = ["Pending", "Active", "Inactive", "Suspended"] as const;
export const CREATABLE_ROLES = ["Procurement Broker", "Supplier", "Evaluation Committee"] as const;
export const PASSWORD_MIN = 8;
/** Status changes to OFFER from a status (mirrors the entity's rules; the server enforces them and refuses Administrator and own accounts). */
export const NEXT_STATUSES: Record<string, Array<{ to: string; label: string }>> = {
  Pending: [{ to: "Active", label: "Approve" }, { to: "Inactive", label: "Reject" }],
  Active: [{ to: "Suspended", label: "Suspend" }, { to: "Inactive", label: "Deactivate" }],
  Inactive: [{ to: "Active", label: "Reactivate" }],
  Suspended: [{ to: "Active", label: "Reactivate" }, { to: "Inactive", label: "Deactivate" }],
};
export const canManage = (u: { roleName: string }, meId: string | undefined, userId: string) => u.roleName !== "Administrator" && userId !== meId;
export interface CreateUserForm { fullName: string; email: string; password: string; roleName: string }
export function createUserProblems(f: CreateUserForm): Partial<Record<keyof CreateUserForm, string>> {
  const p: Partial<Record<keyof CreateUserForm, string>> = {};
  if (f.fullName.trim() === "") p.fullName = "Enter the full name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) p.email = "Enter a valid email address.";
  if (f.password.length < PASSWORD_MIN) p.password = `Use at least ${PASSWORD_MIN} characters.`;
  if (!(CREATABLE_ROLES as readonly string[]).includes(f.roleName)) p.roleName = "Choose a role.";
  return p;
}
/** Stage 11: who the Administrator may edit (name/email): anyone except ANOTHER Administrator. The server enforces the same rule. */
export const canEditProfile = (u: { roleName: string }, meId: string | undefined, userId: string) => u.roleName !== "Administrator" || userId === meId;
/** Password reset follows the status-change rule: not your own account (use Change password) and not an Administrator. */
export const canResetPassword = canManage;
export interface ProfileForm { fullName: string; email: string }
export function profileProblems(f: ProfileForm): Partial<Record<keyof ProfileForm, string>> {
  const p: Partial<Record<keyof ProfileForm, string>> = {};
  if (f.fullName.trim() === "") p.fullName = "Enter the full name.";
  else if (f.fullName.trim().length > 100) p.fullName = "Use at most 100 characters.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) p.email = "Enter a valid email address.";
  return p;
}
/** Only the fields that changed are sent. null when nothing changed. */
export function profileChanges(original: ProfileForm, f: ProfileForm): { fullName?: string; email?: string } | null {
  const out: { fullName?: string; email?: string } = {};
  if (f.fullName.trim() !== original.fullName) out.fullName = f.fullName.trim();
  if (f.email.trim().toLowerCase() !== original.email.toLowerCase()) out.email = f.email.trim();
  return Object.keys(out).length === 0 ? null : out;
}
