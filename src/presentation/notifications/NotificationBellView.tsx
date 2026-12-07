import { formatUnreadBadge } from "./notificationView";

/** The bell as a pure function of the unread count: a link to /notifications with a badge when there is something unread. */
export function NotificationBellView({ count }: { count: number }) {
  const badge = formatUnreadBadge(count);
  return (
    <a href="/notifications" aria-label={badge === "" ? "Notifications" : `Notifications, ${count} unread`} style={{ position: "relative", textDecoration: "none", color: "inherit" }}>
      <span aria-hidden="true" style={{ fontSize: "1.25rem" }}>🔔</span>
      {badge !== "" && (
        <span style={{ position: "absolute", top: -6, right: -10, minWidth: 18, padding: "0 4px", borderRadius: 9, background: "var(--danger)", color: "var(--surface)", fontSize: 11, lineHeight: "18px", textAlign: "center" }}>{badge}</span>
      )}
    </a>
  );
}
