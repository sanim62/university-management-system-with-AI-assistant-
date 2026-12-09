import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import NavIcon from "./pages/NavIcons";

/**
 * Pop-up notifications.
 *   const toast = useToast();  toast.success("Request sent");  toast.error("Could not save");
 *   const [message, setMessage] = useFlash("success");  // setMessage("Saved") shows a pop-up every time
 */
const ToastContext = createContext(null);

const DURATION = { success: 5000, error: 9000 }; // ms; errors stay longer so they can be read
const MAX_VISIBLE = 3;
let nextId = 1;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());   // id -> timeout
  const armed = useRef(new Map());    // id -> the bump its timer was set for
  const held = useRef(new Set());     // ids paused by hover or keyboard focus

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    armed.current.delete(id);
    held.current.delete(id);
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  // Same message again: refresh the existing pop-up instead of stacking copies.
  const push = useCallback((tone, text) => {
    setToasts((list) => {
      const same = list.find((t) => t.tone === tone && t.text === text);
      if (same) return list.map((t) => (t === same ? { ...t, bump: t.bump + 1 } : t));
      return [...list, { id: nextId++, tone, text, bump: 0 }].slice(-MAX_VISIBLE);
    });
  }, []);

  const startTimer = useCallback((t) => {
    clearTimeout(timers.current.get(t.id));
    timers.current.set(t.id, setTimeout(() => dismiss(t.id), DURATION[t.tone] ?? 5000));
  }, [dismiss]);

  useEffect(() => {
    const live = new Set(toasts.map((t) => t.id));
    for (const id of [...timers.current.keys()]) {
      if (!live.has(id)) { clearTimeout(timers.current.get(id)); timers.current.delete(id); armed.current.delete(id); }
    }
    for (const t of toasts) {
      if (armed.current.get(t.id) !== t.bump && !held.current.has(t.id)) {
        armed.current.set(t.id, t.bump);
        startTimer(t);
      }
    }
  }, [toasts, startTimer]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  function hold(t) { held.current.add(t.id); clearTimeout(timers.current.get(t.id)); }
  function release(t) { held.current.delete(t.id); startTimer(t); }

  const api = useMemo(() => ({
    push, dismiss,
    success: (text) => push("success", text),
    error: (text) => push("error", text),
  }), [push, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-region" role="region" aria-label="Notifications">
        {toasts.map((t) => (
          <div
            key={`${t.id}-${t.bump}`}
            className={`toast toast--${t.tone}`}
            role={t.tone === "error" ? "alert" : "status"}
            onMouseEnter={() => hold(t)}
            onMouseLeave={() => release(t)}
            onFocus={() => hold(t)}
            onBlur={() => release(t)}
          >
            <span className="toast-icon"><NavIcon name={t.tone === "error" ? "alert" : "verified"} size={18} /></span>
            <p className="toast-text">{t.text}</p>
            <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>
              <NavIcon name="close" size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

/** Drop-in for useState(""): the value works as before, and every non-empty set also shows a pop-up. */
export function useFlash(tone) {
  const { push } = useToast();
  const [value, setValue] = useState("");
  const set = useCallback((next) => {
    setValue(next);
    if (typeof next === "string" && next.trim()) push(tone, next);
  }, [push, tone]);
  return [value, set];
}
