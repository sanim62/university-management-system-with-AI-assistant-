import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../AuthContext";
import AuthShell, { AuthAlert, AuthBrand, SignupSteps } from "./AuthShell";

import { useFlash } from "../ToastContext";
export default function VerifyCode() {
  const location = useLocation();
  const navigate = useNavigate();
  const { login } = useAuth();
  const [email, setEmail] = useState(location.state?.email || "");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useFlash("success");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);

  async function handleVerify(e) {
    e.preventDefault();
    setError("");
    setInfo("");
    setLoading(true);
    try {
      const data = await api.verify({ email, code: code.trim() });
      login(data.token, data.user);
      navigate("/dashboard");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    setError("");
    setInfo("");
    setResending(true);
    try {
      const data = await api.resendCode({ email });
      setInfo(data.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setResending(false);
    }
  }

  return (
    <AuthShell>
      <div className="auth-page auth-card">
        <AuthBrand />
        <SignupSteps current={2} />
        <h1>Check your email</h1>
        <p className="auth-intro">
          We sent a verification code to your KUET email. Enter it below to activate your account.
        </p>
        <form onSubmit={handleVerify}>
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <label>
            Verification code
            <input
              type="text"
              className="code-input"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              autoCapitalize="off"
              spellCheck={false}
              maxLength={6}
              required
            />
          </label>
          <div className="auth-messages">
            <AuthAlert tone="error">{error}</AuthAlert>
          </div>
          <button type="submit" disabled={loading} aria-busy={loading}>
            {loading ? "Verifying…" : "Verify and continue"}
          </button>
        </form>
        <div className="auth-foot">
          <span>
            Didn't get a code?{" "}
            <button type="button" className="link-button" onClick={handleResend} disabled={resending || !email}>
              {resending ? "Sending…" : "Send a new code"}
            </button>
          </span>
          <Link to="/register">Back to sign-up</Link>
        </div>
      </div>
    </AuthShell>
  );
}
