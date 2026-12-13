import { useState } from 'react';

/** Text box plus the red round mic button. Each press listens for one question; pressing while listening stops. */
export function Composer({ onSend, onTalkNow, listening }: { onSend: (text: string) => void; onTalkNow: () => void; listening: boolean }) {
  const [text, setText] = useState('');
  const send = () => {
    if (!text.trim()) return;
    onSend(text);
    setText('');
  };
  const micLabel = listening ? 'Stop listening' : 'Talk to the coach';
  return (
    <div className="composer">
      <input
        aria-label="Type a message"
        placeholder="Type a message…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') send();
        }}
      />
      <button className={`mic-btn ${listening ? 'mic-btn--on' : ''}`} title={micLabel} aria-label={micLabel} aria-pressed={listening} onClick={onTalkNow}>
        {listening ? '■' : '🎤'}
      </button>
    </div>
  );
}
