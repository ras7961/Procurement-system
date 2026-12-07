import { Loading } from "@/presentation/shell/ui";
import { notificationHref, type NotificationsScreen } from "./notificationView";

export interface NotificationListViewProps {
  screen: NotificationsScreen;
  actionError: string | null;
  onRetry: () => void;
  onMarkOne: (id: string) => void;
  onMarkAll: () => void;
  onLoadMore: (cursor: string) => void;
}

/** The notifications page as a pure function of its state: loading, signed out, error, empty, or the list. */
export function NotificationListView({ screen, actionError, onRetry, onMarkOne, onMarkAll, onLoadMore }: NotificationListViewProps) {
  return (
    <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1rem" }}>
      <h1>Notifications</h1>
      {screen.kind === "loading" && <Loading>Loading notifications…</Loading>}
      {screen.kind === "signedOut" && <p>Please sign in to see your notifications.</p>}
      {screen.kind === "error" && (
        <p role="alert">{screen.message} <button type="button" onClick={onRetry}>Retry</button></p>
      )}
      {screen.kind === "empty" && <p>You have no notifications.</p>}
      {actionError !== null && <p role="alert">{actionError}</p>}
      {screen.kind === "list" && (
        <>
          <p>
            {screen.unreadCount} unread{" "}
            {screen.unreadCount > 0 && <button type="button" onClick={() => onMarkAll()}>Mark all as read</button>}
          </p>
          <ul style={{ listStyle: "none", padding: 0 }}>
            {screen.items.map((n) => {
              const href = notificationHref(n);
              return (
                <li key={n.notificationId} style={{ padding: "0.75rem 0", borderBottom: "1px solid #ddd", fontWeight: n.read ? 400 : 600 }}>
                  <div>{!n.read && <span aria-label="unread" style={{ color: "var(--danger)" }}>● </span>}{n.title}</div>
                  <div style={{ fontWeight: 400 }}>{n.message}</div>
                  <small>{new Date(n.createdAt).toLocaleString()}</small>{" "}
                  {href !== null && <a href={href}>View</a>}{" "}
                  {!n.read && <button type="button" onClick={() => onMarkOne(n.notificationId)}>Mark as read</button>}
                </li>
              );
            })}
          </ul>
          {screen.nextCursor !== null && <button type="button" onClick={() => onLoadMore(screen.nextCursor as string)}>Load more</button>}
        </>
      )}
    </main>
  );
}
