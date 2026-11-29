import { useEffect, useRef } from 'react';
import type { Entry } from '../core/transcript';
import { Markdown } from './Markdown';

export function ChatHistory({ entries, interimUser }: { entries: readonly Entry[]; interimUser: string }) {
  const end = useRef<HTMLDivElement>(null);
  // Block body on purpose: newer Chrome returns a Promise from scrollIntoView, and an effect must
  // return nothing or a cleanup function.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [entries, interimUser]);

  return (
    <div className="history" role="log" aria-label="Conversation">
      {entries.length === 0 && !interimUser && <p className="history-empty">Ask anything, like "How do I sell my car on Facebook?"</p>}
      {entries.map((e) => (
        <div key={e.id} className={`bubble bubble--${e.role}`}>
          <span className="bubble-src" aria-label={e.source === 'voice' ? 'spoken' : 'typed'}>
            {e.source === 'voice' ? '🎤' : '⌨'}
          </span>
          {e.text}
          {e.markdown && <Markdown text={e.markdown} />}
        </div>
      ))}
      {interimUser && <div className="bubble bubble--user bubble--interim">{interimUser}</div>}
      <div ref={end} />
    </div>
  );
}
