import { useEffect, useRef, useState } from "react";
import NavIcon from "./NavIcons";

const STORAGE_KEY = "kuetTheme";

export const ACCENTS = [
  { id: "sapphire", label: "Sapphire", color: "#2f63e8" },
  { id: "violet", label: "Violet", color: "#7c5cf0" },
  { id: "teal", label: "Teal", color: "#0b8277" },
  { id: "emerald", label: "Emerald", color: "#0f7d49" },
  { id: "orange", label: "Orange", color: "#b84d08" },
  { id: "rose", label: "Rose", color: "#d6336c" },
];

export const FONTS = [
  { id: "jakarta", label: "Plus Jakarta Sans", note: "Default", family: '"Plus Jakarta Sans", sans-serif' },
  { id: "inter", label: "Inter", note: "Neutral", family: "Inter, sans-serif" },
  { id: "sora", label: "Sora", note: "Geometric", family: "Sora, sans-serif" },
  { id: "dmsans", label: "DM Sans", note: "Friendly", family: '"DM Sans", sans-serif' },
  { id: "system", label: "System font", note: "Fastest", family: "system-ui, sans-serif" },
];

const DEFAULTS = { accent: "sapphire", font: "jakarta" };

function readTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return {
      accent: ACCENTS.some((a) => a.id === saved.accent) ? saved.accent : DEFAULTS.accent,
      font: FONTS.some((f) => f.id === saved.font) ? saved.font : DEFAULTS.font,
    };
  } catch {
    return DEFAULTS;
  }
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme.accent === DEFAULTS.accent) root.removeAttribute("data-accent");
  else root.setAttribute("data-accent", theme.accent);
  if (theme.font === DEFAULTS.font) root.removeAttribute("data-font");
  else root.setAttribute("data-font", theme.font);
}

export default function ThemeMenu() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState(readTheme);
  const wrapRef = useRef(null);

  useEffect(() => {
    applyTheme(theme);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(theme)); }
    catch { /* storage may be unavailable */ }
  }, [theme]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => event.key === "Escape" && setOpen(false);
    const onClick = (event) => { if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousedown", onClick); };
  }, [open]);

  return (
    <div className="theme-menu" ref={wrapRef}>
      <button type="button" className="topbar-icon-btn" onClick={() => setOpen((v) => !v)} aria-label="Appearance settings" aria-haspopup="dialog" aria-expanded={open} title="Appearance">
        <NavIcon name="theme" size={19} />
      </button>
      {open && (
        <div className="theme-popover" role="dialog" aria-label="Appearance settings">
          <h3>Appearance</h3>

          <h4 id="accent-label">Accent color</h4>
          <div className="swatch-row" role="radiogroup" aria-labelledby="accent-label">
            {ACCENTS.map((a) => (
              <button key={a.id} type="button" role="radio" aria-checked={theme.accent === a.id} aria-label={a.label} title={a.label}
                className="swatch" style={{ "--swatch": a.color }} onClick={() => setTheme((t) => ({ ...t, accent: a.id }))}>
                {theme.accent === a.id && <span aria-hidden="true">✓</span>}
              </button>
            ))}
          </div>

          <h4 id="font-label">Font</h4>
          <div className="font-list" role="radiogroup" aria-labelledby="font-label">
            {FONTS.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={theme.font === f.id} className="font-option"
                style={{ fontFamily: f.family }} onClick={() => setTheme((t) => ({ ...t, font: f.id }))}>
                <span>{f.label}</span><small>{f.note}</small>
              </button>
            ))}
          </div>

          <div className="theme-popover-footer">
            <button type="button" className="btn-ghost btn-sm" onClick={() => setTheme(DEFAULTS)}>Reset to default</button>
          </div>
        </div>
      )}
    </div>
  );
}
