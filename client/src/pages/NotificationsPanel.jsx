import { useEffect, useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
export default function NotificationsPanel() {
  const [items, setItems] = useState([]);
  const [error, setError] = useFlash("error");

  useEffect(() => {
    load();
  }, []);

  function load() {
    api.notifications().then(setItems).catch((err) => setError(err.message));
  }

  async function markRead(id) {
    await api.markNotificationRead(id);
    load();
  }

  const official = items.filter((n) => n.kind === "notice" || n.kind === "result" || n.kind === "verification" || n.kind === "class_notice");
  const forYou = items.filter((n) => n.kind === "interest" || n.kind === "equipment" || n.kind === "general");

  return (
    <div className="panel">
      <h2>Notifications</h2>

      <h3>Official</h3>
      <NotificationList items={official} onRead={markRead} />

      <h3>For You</h3>
      <NotificationList items={forYou} onRead={markRead} />
    </div>
  );
}

function NotificationList({ items, onRead }) {
  if (items.length === 0) return <p className="hint">Nothing here yet.</p>;
  return (
    <ul className="notification-list">
      {items.map((n) => (
        <li key={n.id} className={n.is_read ? "read" : "unread"}>
          <strong>{n.title}</strong>
          <p>{n.body}</p>
          {!n.is_read && <button onClick={() => onRead(n.id)}>Mark read</button>}
        </li>
      ))}
    </ul>
  );
}
