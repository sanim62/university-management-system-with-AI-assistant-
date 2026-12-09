import { useEffect, useState } from "react";
import { api } from "../api/client";

/** Teacher: the CR and ACR of the classes I teach, with the contact details they entered. */
export default function TeacherClassRepsPanel() {
  const [batches, setBatches] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.teacherClassReps().then(setBatches).catch((err) => setError(err.message));
  }, []);

  if (error) return <div className="panel"><p className="error" role="alert">{error}</p></div>;
  if (!batches) return <div className="panel"><p className="hint">Loading...</p></div>;
  if (batches.length === 0) {
    return <div className="panel"><p className="hint">You have no current classes with students. CR and ACR appear here for the classes you teach.</p></div>;
  }

  const dash = (v) => v || <span className="hint">Not provided</span>;

  return (
    <div className="panel">
      {batches.map((b) => (
        <section key={`${b.department}|${b.session}|${b.term}`}>
          <h3>
            {b.department} <span className="hint">· session {b.session} · term {b.term}</span>
          </h3>
          {b.sections.map((sec) => (
            <div key={sec.section || "none"} style={{ overflowX: "auto" }}>
              {sec.section && <h4>Section {sec.section}</h4>}
              <table>
                <thead>
                  <tr>
                    <th>Role</th><th>Roll</th><th>Name</th><th>Section</th><th>Mobile</th><th>WhatsApp</th><th>Gmail</th>
                  </tr>
                </thead>
                <tbody>
                  {sec.seats.map(({ position, rep }) =>
                    rep ? (
                      <tr key={position}>
                        <td><strong>{position}</strong></td>
                        <td>{rep.roll}</td>
                        <td>{rep.name}</td>
                        <td>{rep.section || "—"}</td>
                        <td>{dash(rep.mobile)}</td>
                        <td>{dash(rep.whatsapp)}</td>
                        <td>{dash(rep.email)}</td>
                      </tr>
                    ) : (
                      <tr key={position}>
                        <td><strong>{position}</strong></td>
                        <td colSpan={6} className="hint">Not assigned yet</td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
