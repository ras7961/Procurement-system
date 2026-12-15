import { Loading } from "@/presentation/shell/ui";
import { notificationHref, splitByRead, type NotificationItem, type NotificationsScreen } from "./notificationView";

export interface NotificationListViewProps {
  screen: NotificationsScreen;
  onRetry: () => void;
  onLoadMore: (cursor: string) => void;
}

/** One notification: unread ones carry a red edge and dot, seen ones are plain. */
function NotificationRow({ item }: { item: NotificationItem }) {
  const href = notificationHref(item);
  return (
    <li
      style={{
        padding: "0.75rem 0",
        paddingLeft: item.read ? 0 : "0.75rem",
        borderBottom: "1px solid var(--border-soft)",
        borderLeft: item.read ? undefined : "4px solid var(--danger)",
        fontWeight: item.read ? 400 : 600,
      }}
    >
      <div>{!item.read && <span aria-label="unread" style={{ color: "var(--danger)" }}>● </span>}{item.title}</div>
      <div style={{ fontWeight: 400 }}>{item.message}</div>
      <small>{new Date(item.createdAt).toLocaleString()}</small>{" "}
      {href !== null && <a href={href}>View</a>}
    </li>
  );
}

/** The notifications page as a pure function of its state: loading, signed out, error, empty, or the list. */
export function NotificationListView({ screen, onRetry, onLoadMore }: NotificationListViewProps) {
  return (
    <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1rem" }}>
      <h1>Notifications</h1>
      {screen.kind === "loading" && <Loading>Loading notifications…</Loading>}
      {screen.kind === "signedOut" && <p>Please sign in to see your notifications.</p>}
      {screen.kind === "error" && (
        <p role="alert">{screen.message} <button type="button" onClick={onRetry}>Retry</button></p>
      )}
      {screen.kind === "empty" && <p>You have no notifications.</p>}
      {screen.kind === "list" && (() => {
        const { unread, read } = splitByRead(screen.items);
        return (
          <>
            <ul style={{ listStyle: "none", padding: 0 }}>
              {unread.map((item) => <NotificationRow key={item.notificationId} item={item} />)}
              {unread.length > 0 && read.length > 0 && (
                <li aria-hidden="true" style={{ borderTop: "2px solid var(--danger)", margin: "0.25rem 0" }} />
              )}
              {read.map((item) => <NotificationRow key={item.notificationId} item={item} />)}
            </ul>
            {screen.nextCursor !== null && <button type="button" onClick={() => onLoadMore(screen.nextCursor as string)}>Load more</button>}
          </>
        );
      })()}
    </main>
  );
}
