import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api/client";
import { STATUS_LABEL } from "./BorrowDesk";

import { useFlash } from "../ToastContext";
/** Shows the part the person already typed normally and the rest in bold, like a search engine does. */
function SuggestionText({ name, typed }) {
  const t = typed.trim();
  if (t && name.toLowerCase().startsWith(t.toLowerCase())) {
    return <span className="suggest-text">{name.slice(0, t.length)}<b>{name.slice(t.length)}</b></span>;
  }
  return <span className="suggest-text">{name}</span>;
}

export default function EquipmentPanel() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useFlash("error");
  const [loading, setLoading] = useState(false);

  // Borrow requests: the inline "why do you need it" form, the last outcome, and the person's own requests.
  const [openFor, setOpenFor] = useState(null);
  const [purpose, setPurpose] = useState("");
  const [sending, setSending] = useState(false);
  const [borrowMsg, setBorrowMsg] = useState(null);
  const [mine, setMine] = useState([]);

  async function loadMine() {
    try {
      setMine(await api.myBorrowRequests());
    } catch {
      /* the list is a convenience; searching still works without it */
    }
  }

  useEffect(() => { loadMine(); }, []);

  // Suggestions that appear under the search box while typing.
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggest, setShowSuggest] = useState(false);
  const [active, setActive] = useState(-1);
  const requestId = useRef(0);
  const boxRef = useRef(null);
  const listId = useId();

  // Look up suggestions shortly after the person stops typing; ignore answers that arrive late.
  useEffect(() => {
    const text = q.trim();
    if (!showSuggest || text.length < 2) {
      setSuggestions([]);
      return undefined;
    }
    const id = ++requestId.current;
    const timer = setTimeout(async () => {
      try {
        const data = await api.suggestEquipment(text);
        if (id === requestId.current) {
          setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
          setActive(-1);
        }
      } catch {
        if (id === requestId.current) setSuggestions([]);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [q, showSuggest]);

  async function runSearch(text) {
    setError("");
    setShowSuggest(false);
    setSuggestions([]);
    setLoading(true);
    try {
      const data = await api.searchEquipment(text);
      setResults(data.results);
      setNotFound(data.notFound);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleSearch(e) {
    e.preventDefault();
    runSearch(q);
  }

  function choose(name) {
    setQ(name);
    runSearch(name);
  }

  function handleKeyDown(e) {
    const open = showSuggest && suggestions.length > 0;
    if (e.key === "Escape") {
      setShowSuggest(false);
    } else if (open && e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (open && e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (open && e.key === "Enter" && active >= 0) {
      e.preventDefault();
      choose(suggestions[active].name);
    }
  }

  async function sendRequest(eq) {
    setSending(true);
    setBorrowMsg(null);
    try {
      await api.requestBorrow(eq.id, purpose.trim() || undefined);
      setBorrowMsg({ ok: true, text: `Request sent for ${eq.name}. The lab team has been notified and you will get a notification when it is reviewed. Once approved, go to ${eq.lab_room} and show your roll number to collect it.` });
      setOpenFor(null);
      setPurpose("");
      loadMine();
    } catch (err) {
      setBorrowMsg({ ok: false, text: err.message });
    } finally {
      setSending(false);
    }
  }

  function statusHint(r) {
    const when = (v) => new Date(v).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    if (r.status === "requested") return "Waiting for the lab team to review your request.";
    if (r.status === "approved") {
      return `Approved. Go to ${r.lab_room} and show your ${r.requester_roll ? `roll number (${r.requester_roll})` : "university ID"} to the lab assistant to collect it.${r.review_note ? ` Note: ${r.review_note}` : ""}`;
    }
    if (r.status === "borrowed") return `With you since ${when(r.handed_over_at)}. Please return it to ${r.lab_room} when you are done.`;
    if (r.status === "returned") return `Returned ${when(r.returned_at)}.`;
    return `Not approved.${r.review_note ? ` Reason: ${r.review_note}` : ""}`;
  }

  const open = showSuggest && suggestions.length > 0;

  return (
    <div className="panel">
      <h2>Find Lab Equipment</h2>
      <form onSubmit={handleSearch} className="ask-form">
        <div
          className="suggest-box"
          ref={boxRef}
          onBlur={(e) => { if (!boxRef.current?.contains(e.relatedTarget)) setShowSuggest(false); }}
        >
          <input
            value={q}
            onChange={(e) => { setQ(e.target.value); setShowSuggest(true); }}
            onFocus={() => { if (q.trim().length >= 2) setShowSuggest(true); }}
            onKeyDown={handleKeyDown}
            placeholder="e.g. oscilloscope"
            autoComplete="off"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          />
          {open && (
            <ul className="suggest-list" id={listId} role="listbox">
              {suggestions.map((s, i) => (
                <li
                  key={s.name}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? "is-active" : ""}
                  onMouseDown={(e) => { e.preventDefault(); choose(s.name); }}
                  onMouseEnter={() => setActive(i)}
                >
                  <svg className="suggest-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M15.5 15.5L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
                  <SuggestionText name={s.name} typed={q} />
                  {(s.labRoom || s.category) && <small>{s.labRoom || s.category}</small>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <button type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Searching..." : "Search"}
        </button>
      </form>

      {notFound && (
        <p className="hint">
          Nothing closely matching "{q}" was found in any lab. We've logged your request —
          you'll be notified automatically if this becomes available.
        </p>
      )}

      {borrowMsg && <p className={borrowMsg.ok ? "hint borrow-ok" : "error"} role="status">{borrowMsg.text}</p>}

      <ul className="equipment-list">
        {results.map((eq) => (
          <li key={eq.id}>
            <strong>{eq.name}</strong> — {eq.lab_room} ({eq.quantity_available} available)
            <p>{eq.borrow_procedure}</p>
            {openFor === eq.id ? (
              <div className="borrow-form">
                <input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="Why do you need it? (optional)" maxLength={300} aria-label="Purpose of the request" />
                <div className="borrow-buttons">
                  <button type="button" className="btn-soft btn-sm" onClick={() => sendRequest(eq)} disabled={sending} aria-busy={sending}>{sending ? "Sending…" : "Send request"}</button>
                  <button type="button" className="btn-outline btn-sm" onClick={() => setOpenFor(null)} disabled={sending}>Cancel</button>
                </div>
              </div>
            ) : (
              <button type="button" className="btn-soft btn-sm" onClick={() => { setOpenFor(eq.id); setPurpose(""); setBorrowMsg(null); }} disabled={eq.quantity_available <= 0}>
                Request to borrow
              </button>
            )}
          </li>
        ))}
      </ul>

      {mine.length > 0 && (
        <section className="my-borrows">
          <h3>My borrow requests</h3>
          <ul className="equipment-list borrow-list">
            {mine.map((r) => (
              <li key={r.id} className="borrow-card">
                <div className="borrow-card-head">
                  <div><strong>{r.equipment_name}</strong><span className="borrow-room"> · {r.lab_room}</span></div>
                  <span className={`status-chip status-${r.status}`}>{STATUS_LABEL[r.status] || r.status}</span>
                </div>
                <p className="borrow-line">{statusHint(r)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
