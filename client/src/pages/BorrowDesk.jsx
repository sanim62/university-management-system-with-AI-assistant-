import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client";

import { useFlash } from "../ToastContext";
const TABS = [
  { id: "requested", label: "To review" },
  { id: "approved", label: "Ready for pickup" },
  { id: "borrowed", label: "With students" },
  { id: "history", label: "History" },
];

export const STATUS_LABEL = {
  requested: "Waiting for review",
  approved: "Approved · ready for pickup",
  borrowed: "Borrowed",
  returned: "Returned",
  rejected: "Not approved",
};

const EMPTY_TEXT = {
  requested: "No requests are waiting for review.",
  approved: "Nobody is waiting to collect an item right now.",
  borrowed: "No items are out with students.",
  history: "Nothing in the history yet.",
};

function formatWhen(value) {
  return value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
}

/** One request, with the actions that make sense for its current step. */
function RequestCard({ item, onDone, onError }) {
  const [note, setNote] = useState("");
  const [roll, setRoll] = useState("");
  const [busy, setBusy] = useState(false);
  const needsRoll = Boolean(item.requester_roll);

  async function act(status) {
    setBusy(true);
    onError("");
    try {
      await api.updateBorrowRequest(item.id, {
        status,
        note: note.trim() || undefined,
        roll: status === "borrowed" ? roll : undefined,
      });
      onDone();
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="borrow-card">
      <div className="borrow-card-head">
        <div>
          <strong>{item.equipment_name}</strong>
          <span className="borrow-room"> · {item.lab_room}</span>
        </div>
        <span className={`status-chip status-${item.status}`}>{STATUS_LABEL[item.status] || item.status}</span>
      </div>

      <p className="borrow-person">
        <b>{item.requester_name}</b>
        {item.requester_roll ? <span className="borrow-roll">Roll {item.requester_roll}</span> : <span className="borrow-roll">University staff</span>}
        {item.requester_department && <span> · {item.requester_department}</span>}
        {item.requester_mobile && <span> · {item.requester_mobile}</span>}
      </p>
      {item.purpose && <p className="borrow-line">Purpose: {item.purpose}</p>}
      <p className="borrow-line muted">
        Requested {formatWhen(item.requested_at)}
        {item.handed_over_at && ` · handed over ${formatWhen(item.handed_over_at)}`}
        {item.returned_at && ` · returned ${formatWhen(item.returned_at)}`}
      </p>
      {item.review_note && <p className="borrow-line muted">Note: {item.review_note}</p>}

      {item.status === "requested" && (
        <div className="borrow-actions">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the student (optional), e.g. come after 10am" maxLength={300} aria-label="Note for the student" />
          <div className="borrow-buttons">
            <button type="button" className="btn-soft btn-sm" disabled={busy} onClick={() => act("approved")}>Approve</button>
            <button type="button" className="btn-outline btn-sm" disabled={busy} onClick={() => act("rejected")}>Reject</button>
          </div>
        </div>
      )}

      {item.status === "approved" && (
        <div className="borrow-actions">
          {needsRoll ? (
            <label className="borrow-roll-check">
              Match the roll number on the student's ID card
              <input value={roll} onChange={(e) => setRoll(e.target.value)} placeholder="Type the roll number from the ID card" inputMode="numeric" autoComplete="off" />
            </label>
          ) : (
            <p className="borrow-line muted">Check the staff member's university ID before handing the item over.</p>
          )}
          <div className="borrow-buttons">
            <button type="button" className="btn-soft btn-sm" disabled={busy || (needsRoll && !roll.trim())} onClick={() => act("borrowed")}>Hand over item</button>
            <button type="button" className="btn-outline btn-sm" disabled={busy} onClick={() => act("rejected")}>Cancel approval</button>
          </div>
        </div>
      )}

      {item.status === "borrowed" && (
        <div className="borrow-actions">
          <div className="borrow-buttons">
            <button type="button" className="btn-soft btn-sm" disabled={busy} onClick={() => act("returned")}>Mark returned</button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Borrow Desk — for admins and lab staff.
 * Review new requests, then, when the student comes to the lab, find them by roll
 * number and hand the item over (the server checks the roll number you type).
 */
export default function BorrowDesk() {
  const [tab, setTab] = useState("requested");
  const [roll, setRoll] = useState("");
  const [items, setItems] = useState(null);
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);

  const rollQuery = roll.trim();
  // Searching by roll looks across every open request, whatever tab is showing.
  const status = rollQuery ? "active" : tab;

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const data = await api.borrowDeskList({ status, roll: rollQuery });
      if (id === requestId.current) {
        setItems(data);
        setError("");
      }
    } catch (err) {
      if (id === requestId.current) setError(err.message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [status, rollQuery]);

  useEffect(() => {
    const timer = setTimeout(load, rollQuery ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, rollQuery]);

  return (
    <section className="borrow-desk">
      <h3>Borrow Desk</h3>
      <p className="hint">
        Review borrow requests, then hand items over at the lab. When a student arrives, type their roll number to find
        their approved request. The system only accepts the handover if the roll number you confirm matches the request.
      </p>

      <input
        className="borrow-search"
        type="search"
        inputMode="numeric"
        value={roll}
        onChange={(e) => setRoll(e.target.value)}
        placeholder="Find a student by roll number, e.g. 2207074"
        aria-label="Find a student by roll number"
        autoComplete="off"
      />

      <div className="tabs-row" role="tablist">
        {TABS.map(({ id, label }) => (
          <button key={id} type="button" role="tab" aria-selected={!rollQuery && tab === id} className={`tab-btn${!rollQuery && tab === id ? " active" : ""}`} onClick={() => { setRoll(""); setTab(id); }}>
            {label}
          </button>
        ))}
        <button type="button" className="btn-outline btn-sm borrow-refresh" onClick={load} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
      </div>

      {rollQuery && <p className="hint">Showing every open request for roll numbers starting with “{rollQuery}”.</p>}
      {items && items.length === 0 && !loading && (
        <p className="hint">{rollQuery ? "No open request found for that roll number." : EMPTY_TEXT[tab]}</p>
      )}

      <ul className="equipment-list borrow-list">
        {(items || []).map((item) => (
          <RequestCard key={`${item.id}-${item.status}`} item={item} onDone={load} onError={setError} />
        ))}
      </ul>
    </section>
  );
}
