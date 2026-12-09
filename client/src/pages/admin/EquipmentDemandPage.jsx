import { useState } from "react";
import { api } from "../../api/client";

import { useFlash } from "../../ToastContext";
export default function EquipmentDemandList() {
  const [items, setItems] = useState(null);
  const [error, setError] = useFlash("error");

  async function load() {
    setError("");
    try {
      const data = await api.listEquipmentDemand();
      setItems(data);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section>
      <h3>Equipment Demand</h3>
      <p className="hint">
        Things students have searched for that no lab currently has, ranked by how many unique
        students asked. Add the matching equipment from the Equipment Import page and these students are notified automatically.
      </p>
      <button onClick={load}>{items === null ? "Load demand list" : "Refresh"}</button>
      {items && items.length === 0 && <p className="hint">No unmet demand logged yet.</p>}
      {items && items.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Requested item</th>
              <th>Students</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {items.map((d) => (
              <tr key={d.id}>
                <td>{d.query_text}</td>
                <td>{d.search_count}</td>
                <td>{d.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
