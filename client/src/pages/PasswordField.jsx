import { useState } from "react";

/** Password input with a Show / Hide toggle. */
export default function PasswordField({
  label = "Password",
  value,
  onChange,
  autoComplete,
  minLength,
  hint,
  required = true,
  className = "",
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className={className}>
      {label}
      <span className="input-affix">
        <input
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          minLength={minLength}
          required={required}
        />
        <button
          type="button"
          className="affix-btn"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-label={visible ? "Hide password" : "Show password"}
        >
          {visible ? "Hide" : "Show"}
        </button>
      </span>
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  );
}
