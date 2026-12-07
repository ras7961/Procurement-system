/** Pure client-side form checks for sign-in and registration. They only save a round trip: the API validates again and is the authority. */
export const PASSWORD_MIN = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export interface LoginForm { email: string; password: string }
export interface RegisterForm { fullName: string; email: string; password: string; confirm: string }
export type Problems<T> = Partial<Record<keyof T, string>>;

export function loginProblems(f: LoginForm): Problems<LoginForm> {
  const p: Problems<LoginForm> = {};
  if (!EMAIL.test(f.email.trim())) p.email = "Enter a valid email address.";
  if (f.password === "") p.password = "Enter your password.";
  return p;
}
export function registerProblems(f: RegisterForm): Problems<RegisterForm> {
  const p: Problems<RegisterForm> = {};
  if (f.fullName.trim() === "") p.fullName = "Enter your full name.";
  if (!EMAIL.test(f.email.trim())) p.email = "Enter a valid email address.";
  if (f.password.length < PASSWORD_MIN) p.password = `Use at least ${PASSWORD_MIN} characters.`;
  if (f.confirm !== f.password) p.confirm = "The passwords do not match.";
  return p;
}
export interface ChangePasswordForm { current: string; next: string; confirm: string }
export const PASSWORD_MAX = 128;
/** Client-side checks for changing a password (the API checks again). The new password must differ from the current one. */
export function changePasswordProblems(f: ChangePasswordForm): Problems<ChangePasswordForm> {
  const p: Problems<ChangePasswordForm> = {};
  if (f.current === "") p.current = "Enter your current password.";
  if (f.next.length < PASSWORD_MIN) p.next = `Use at least ${PASSWORD_MIN} characters.`;
  else if (f.next.length > PASSWORD_MAX) p.next = `Use at most ${PASSWORD_MAX} characters.`;
  else if (f.next === f.current) p.next = "Choose a password different from the current one.";
  if (f.confirm !== f.next) p.confirm = "The passwords do not match.";
  return p;
}
/** Where to go after sign-in: only a same-site path is honoured (no open redirect). */
export function safeNext(next: string | null): string {
  return next !== null && /^\/(?!\/)[A-Za-z0-9/_\-?=&.%]*$/.test(next) ? next : "/dashboard";
}
