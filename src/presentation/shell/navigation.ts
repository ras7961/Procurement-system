/**
 * Role-based navigation. This only decides which LINKS to show; every page and every API call is still authorized by the server, so hiding a
 * link is a convenience, never protection. Roles are the four existing ones; an unknown role gets the neutral links only.
 */
export type RoleName = "Administrator" | "Procurement Broker" | "Supplier" | "Evaluation Committee";
export interface NavItem { href: string; label: string }

const common: NavItem[] = [{ href: "/dashboard", label: "Dashboard" }, { href: "/assistant", label: "AI assistant" }];
const byRole: Record<RoleName, NavItem[]> = {
  Administrator: [{ href: "/requests", label: "Requests" }, { href: "/tenders", label: "Tenders" }, { href: "/suppliers", label: "Suppliers" }, { href: "/awards", label: "Awards" }, { href: "/users", label: "Users" }, { href: "/authority", label: "Award authority" }, { href: "/contracts", label: "Contracts" }, { href: "/insights/delay-risk", label: "Delay risk" }, { href: "/documents", label: "Documents" }, { href: "/audit", label: "Audit log" }, { href: "/reports", label: "Reports" }],
  "Procurement Broker": [{ href: "/requests", label: "Requests" }, { href: "/tenders", label: "Tenders" }, { href: "/suppliers", label: "Suppliers" }, { href: "/awards", label: "Awards" }, { href: "/contracts", label: "Contracts" }, { href: "/insights/delay-risk", label: "Delay risk" }, { href: "/reports", label: "Reports" }],
  Supplier: [{ href: "/tenders", label: "Open tenders" }, { href: "/bids", label: "My bids" }, { href: "/contracts", label: "My contracts" }, { href: "/suppliers/me", label: "My profile" }, { href: "/reports", label: "Reports" }],
  "Evaluation Committee": [{ href: "/committee", label: "My assignments" }, { href: "/tenders", label: "Assigned tenders" }, { href: "/awards", label: "Awards" }, { href: "/reports", label: "Evaluation reports" }, { href: "/notifications", label: "Notifications" }],
};
const isRole = (r: unknown): r is RoleName => typeof r === "string" && Object.prototype.hasOwnProperty.call(byRole, r);

export function navFor(roleName: unknown): NavItem[] {
  return isRole(roleName) ? [...common, ...byRole[roleName]] : [...common];
}

/** Quick actions on the dashboard: only for actions the role can really start (the server still decides). */
export function quickActionsFor(roleName: unknown): NavItem[] {
  switch (roleName) {
    case "Administrator": return [{ href: "/users", label: "Manage users" }, { href: "/tenders", label: "Oversee tenders" }, { href: "/awards", label: "Award approvals" }, { href: "/reports", label: "Reports" }];
    case "Procurement Broker": return [{ href: "/tenders/new", label: "Create tender" }, { href: "/tenders", label: "My tenders" }, { href: "/contracts", label: "Contracts" }];
    case "Supplier": return [{ href: "/tenders", label: "Browse open tenders" }, { href: "/bids", label: "My bids" }, { href: "/suppliers/me", label: "My profile" }];
    case "Evaluation Committee": return [{ href: "/committee", label: "My assignments" }, { href: "/tenders", label: "Assigned tenders" }, { href: "/awards", label: "Awards" }];
    default: return [];
  }
}
