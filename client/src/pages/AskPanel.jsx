import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import NavIcon from "./NavIcons";
import { exportAnswerPdf } from "../utils/answerPdf";

const SUGGESTIONS = [
  "What are the university examination rules?",
  "Where can I find official department notices?",
  "How do I borrow equipment from a laboratory?",
];

// What the assistant is doing while it works; shown in the chat and lit up in the side card.
const PIPELINE = [
  { title: "Understand", wait: "Understanding your question", detail: "Your question is interpreted and prepared for retrieval." },
  { title: "Retrieve", wait: "Searching university knowledge", detail: "Vector similarity and keyword search locate relevant content." },
  { title: "Respond", wait: "Writing your answer", detail: "Gemini generates an answer using retrieved context." },
];
// How long (ms) the waiting animation stays on each step before moving to the next.
const PHASE_MS = [1500, 3500];

/** The animated 3D orb. `thinking` makes everything pulse and spin faster while the AI works. */
function AssistantOrb({ thinking = false }) {
  return (
    <div className={`orb3d${thinking ? " is-thinking" : ""}`} aria-hidden="true">
      <div className="orb3d-halo" />
      <div className="orb3d-scene">
        <div className="orb3d-ring ring-1"><i /></div>
        <div className="orb3d-ring ring-2"><i /></div>
        <div className="orb3d-ring ring-3"><i /></div>
        <div className="orb3d-core"><span className="orb3d-swirl" /><span className="orb3d-shine" /></div>
      </div>
      <span className="orb3d-spark"><NavIcon name="spark" size={34} /></span>
      <b className="orb3d-dot d1" /><b className="orb3d-dot d2" /><b className="orb3d-dot d3" /><b className="orb3d-dot d4" />
    </div>
  );
}

export default function AskPanel() {
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(""); // the question being answered right now
  const [phase, setPhase] = useState(0); // which PIPELINE step the waiting animation is on
  const historyRef = useRef(null);

  // Move the waiting animation through the steps while the answer is being prepared.
  useEffect(() => {
    if (!loading) {
      setPhase(0);
      return undefined;
    }
    const timers = PHASE_MS.map((ms, i) => setTimeout(() => setPhase(i + 1), ms));
    return () => timers.forEach(clearTimeout);
  }, [loading]);

  // Keep the newest message (or the waiting bubble) in view.
  useEffect(() => {
    const box = historyRef.current;
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  }, [history.length, loading]);

  async function handleAsk(e) {
    e.preventDefault();
    const submittedQuestion = question.trim();
    if (!submittedQuestion || loading) return;
    setError("");
    setPending(submittedQuestion);
    setQuestion("");
    setLoading(true);
    try {
      // Send the last few turns so follow-up questions ("what about the second one?") keep their context.
      const recent = history.slice(-3).flatMap((turn) => [
        { role: "user", content: turn.question },
        { role: "assistant", content: String(turn.answer || "").slice(0, 400) },
      ]);
      const data = await api.ask(submittedQuestion, undefined, recent);
      setHistory((current) => [...current, {
        question: submittedQuestion,
        answer: data.answer,
        sources: Array.isArray(data.sources) ? data.sources : [],
      }]);
    } catch (err) {
      setError(err.message);
      setQuestion(submittedQuestion); // give the question back so it can be sent again
    } finally {
      setLoading(false);
      setPending("");
    }
  }

  return (
    <div className="assistant-layout">
      <section className="assistant-main surface-card">
        <div className="assistant-heading">
          <div className="assistant-brand-icon"><NavIcon name="spark" size={24} /></div>
          <div><h2>Ask your university anything.</h2><p>Get contextual answers from university documents, academic records and official information.</p></div>
          <span className="assistant-online"><i /> Online</span>
        </div>

        {history.length === 0 && !loading ? (
          <div className="assistant-empty">
            <AssistantOrb thinking={loading} />
            <h3>How can I help you today?</h3>
            <p>Ask in natural language. The assistant searches relevant university knowledge before composing an answer.</p>
            <div className="suggestion-grid">
              {SUGGESTIONS.map((suggestion) => <button type="button" key={suggestion} onClick={() => setQuestion(suggestion)}>{suggestion}<b aria-hidden="true"><NavIcon name="arrow" size={14} /></b></button>)}
            </div>
          </div>
        ) : (
          <div className="chat-history assistant-history" aria-live="polite" ref={historyRef}>
            {history.map((turn, index) => (
              <article className="chat-turn assistant-turn" key={index}>
                <div className="user-message"><span className="message-avatar" aria-hidden="true">You</span><div><small>You asked</small><p>{turn.question}</p></div></div>
                <div className="ai-message"><span className="message-avatar ai-avatar"><NavIcon name="spark" size={18} /></span><div className="message-content"><small>KUET assistant</small><p className="chat-answer">{turn.answer}</p>
                  {turn.sources.length > 0 && <div className="source-panel"><div className="source-panel-title"><NavIcon name="official" size={15} /> Sources used</div><ul className="chat-sources">{turn.sources.map((source, sourceIndex) => <li key={sourceIndex}><span>{source.document}</span><small>{source.docType} · {(Number(source.relevance || 0) * 100).toFixed(0)}% match</small></li>)}</ul></div>}
                  <div className="answer-actions"><button type="button" className="answer-export" onClick={() => exportAnswerPdf(turn)} title="Save this answer as a PDF"><span aria-hidden="true">⤓</span> Save as PDF</button></div>
                </div></div>
              </article>
            ))}
            {loading && (
              <article className="chat-turn assistant-turn is-pending" aria-busy="true">
                <div className="user-message"><span className="message-avatar" aria-hidden="true">You</span><div><small>You asked</small><p>{pending}</p></div></div>
                <div className="ai-message">
                  <span className="orb3d-mini" aria-hidden="true"><AssistantOrb thinking /></span>
                  <div className="message-content thinking-bubble">
                    <small>KUET assistant</small>
                    <div className="thinking-status" role="status">
                      <span className="thinking-text" key={phase}>{PIPELINE[phase].wait}</span>
                      <span className="thinking-dots" aria-hidden="true"><i /><i /><i /></span>
                    </div>
                    <div className="thinking-skeleton" aria-hidden="true"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>
                    <ol className="thinking-steps" aria-hidden="true">
                      {PIPELINE.map((step, i) => (
                        <li key={step.title} className={i < phase ? "done" : i === phase ? "active" : ""}><i />{step.title}</li>
                      ))}
                    </ol>
                  </div>
                </div>
              </article>
            )}
          </div>
        )}

        <form onSubmit={handleAsk} className={`assistant-composer${loading ? " is-busy" : ""}`}>
          <textarea value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask about courses, exams, notices, policies, equipment…" rows={2} aria-label="Ask the university assistant" />
          <div className="composer-bottom"><span><span className="composer-sparkle"><NavIcon name="spark" size={14} /></span> Answers are grounded in retrieved university information.</span><button type="submit" disabled={loading || !question.trim()} aria-busy={loading}>{loading ? "Thinking…" : "Send question"}<b>↗</b></button></div>
        </form>
        {error && <p className="error assistant-error">{error}</p>}
      </section>
      <aside className="assistant-aside">
        <div className="assistant-trust-card"><span><NavIcon name="spark" size={20} /></span><div><strong>Source-aware answers</strong><p>Look for the source list below an answer to see which university materials were retrieved.</p></div></div>
      </aside>
    </div>
  );
}
