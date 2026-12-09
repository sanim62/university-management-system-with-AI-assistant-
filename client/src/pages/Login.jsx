import { useMemo, useRef, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../AuthContext";
import PasswordField from "./PasswordField";
import { AuthAlert } from "./AuthShell";

// Depth layers that give the 3D star its thickness (z offsets in px).
const STAR_LAYERS = [-9, -4.5, 0, 4.5, 9];

/** Small deterministic pseudo-random so the sky looks the same on every render. */
function seeded(i, salt) {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  const stageRef = useRef(null);

  // Twinkling background stars.
  const sky = useMemo(
    () => Array.from({ length: 44 }, (_, i) => ({
      x: `${(seeded(i, 1) * 100).toFixed(1)}%`,
      y: `${(seeded(i, 2) * 100).toFixed(1)}%`,
      s: `${(2 + seeded(i, 3) * 4).toFixed(1)}px`,
      d: `${(2.5 + seeded(i, 4) * 4).toFixed(1)}s`,
      o: `${(-seeded(i, 5) * 6).toFixed(1)}s`,
    })),
    []
  );

  // The holographic sheen follows the pointer (the card itself stays still).
  function handlePointerMove(e) {
    const el = stageRef.current;
    if (!el) return;
    const px = e.clientX / window.innerWidth;
    const py = e.clientY / window.innerHeight;
    el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
    el.classList.add("is-active");
  }

  function handlePointerLeave() {
    const el = stageRef.current;
    if (!el) return;
    el.classList.remove("is-active");
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await api.login({ email, password });
      login(data.token, data.user);
      navigate("/dashboard");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="holo-stage" ref={stageRef} onPointerMove={handlePointerMove} onPointerLeave={handlePointerLeave}>
      <div className="holo-sky" aria-hidden="true">
        {sky.map((star, i) => (
          <i key={i} style={{ "--x": star.x, "--y": star.y, "--s": star.s, "--d": star.d, "--o": star.o }} />
        ))}
      </div>

      <div className="holo-tilt">
        <div className="auth-page holo-card">
          {/* holographic foil surface */}
          <div className="holo-surface" aria-hidden="true">
            <div className="holo-face"><span className="holo-foil" /><span className="holo-glare" /></div>
          </div>

          {/* rotating 3D star that floats above the card */}
          <div className="holo-star3d" aria-hidden="true">
            <span className="holo-star-glow" />
            <div className="holo-star-spin">
              {STAR_LAYERS.map((z) => <i key={`a${z}`} className="star-face" style={{ transform: `translateZ(${z}px)` }} />)}
              {STAR_LAYERS.map((z) => <i key={`b${z}`} className="star-face" style={{ transform: `rotateY(90deg) translateZ(${z}px)` }} />)}
            </div>
          </div>

          <div className="holo-content">
            <div className="holo-brand">KUET</div>
            <h1>Sign in</h1>
            <p className="holo-sub">Use your KUET account to continue</p>
            <form onSubmit={handleSubmit}>
              <label>
                KUET email
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@student.kuet.ac.bd"
                  autoComplete="username"
                  required
                />
              </label>
              <PasswordField
                value={password}
                onChange={setPassword}
                autoComplete="current-password"
              />
              <AuthAlert tone="error">{error}</AuthAlert>
              <button type="submit" disabled={loading} aria-busy={loading}>
                {loading ? "Signing in…" : "Sign in"}
              </button>
            </form>
            <div className="auth-foot auth-foot--center">
              <span>New here? <Link to="/register">Create an account</Link></span>
              <Link to="/verify-document">Verify a document</Link>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
