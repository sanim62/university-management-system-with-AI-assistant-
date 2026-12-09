import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";

/** Full-height backdrop that centres an auth card, so no page ever shows a background seam. */
export default function AuthShell({ children }) {
  return <main className="auth-shell">{children}</main>;
}

/** KUET lockup shown at the top of every plain auth card. */
export function AuthBrand() {
  return (
    <Link to="/login" className="auth-brand" aria-label="KUET, go to sign in">
      <span className="auth-brand-mark" aria-hidden="true">K</span>
      <span className="auth-brand-name">
        KUET
        <small>University intelligence</small>
      </span>
    </Link>
  );
}

/** Two-step sign-up progress: create the account, then confirm the email. */
export function SignupSteps({ current }) {
  const steps = ["Create account", "Verify email"];
  return (
    <ol className="auth-steps" aria-label="Sign-up progress">
      {steps.map((label, i) => {
        const n = i + 1;
        const state = n < current ? "is-done" : n === current ? "is-current" : "";
        return (
          <li key={label} className={state} aria-current={n === current ? "step" : undefined}>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

/** Inline message used for errors, warnings and confirmations on auth pages. */
export function AuthAlert({ tone = "error", children }) {
  const ref = useRef(null);
  // After a failed submit, move focus to the message so keyboard and screen-reader users find it.
  useEffect(() => {
    if (children && tone === "error") ref.current?.focus();
  }, [children, tone]);
  if (!children) return null;
  return (
    <div
      ref={ref}
      tabIndex={tone === "error" ? -1 : undefined}
      className={`auth-alert auth-alert--${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}
