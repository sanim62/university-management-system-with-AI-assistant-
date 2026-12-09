/**
 * Frame shared by every admin page: the scope banner (for department /
 * administrative admins) above the page content.
 */
export default function AdminPage({ scope, children }) {
  return (
    <div className="panel admin-page">
      {scope.level === "department" && (
        <p className="scope-banner">
          You are the <strong>Department admin</strong> of <strong>{scope.department}</strong>. You can manage this
          department only.
        </p>
      )}
      {scope.level === "administrative" && (
        <p className="scope-banner">
          You are an <strong>Administrative admin</strong>: you handle university-level work. Department matters belong
          to each department's own admin.
        </p>
      )}
      {children}
    </div>
  );
}
