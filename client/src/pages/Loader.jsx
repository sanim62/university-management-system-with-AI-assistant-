/** Spinner + label (and optional skeleton lines) shown while a page loads its data. */
export default function Loader({ label = "Loading…", lines = 0 }) {
  return (
    <div className="loader" role="status" aria-live="polite">
      <span className="loader-ring" aria-hidden="true" />
      <span className="loader-text">{label}</span>
      {lines > 0 && (
        <div className="loader-lines" aria-hidden="true">
          {Array.from({ length: lines }, (_, i) => (
            <span key={i} className="skeleton" style={{ width: `${92 - i * 14}%` }} />
          ))}
        </div>
      )}
    </div>
  );
}
