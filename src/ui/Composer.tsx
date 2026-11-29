import { useState } from 'react';

export function Composer({ onSend, onTalkNow, talkDisabled }: { onSend: (text: string) => void; onTalkNow: () => void; talkDisabled: boolean }) {
  const [text, setText] = useState('');
  const send = () => {
    if (!text.trim()) return;
    onSend(text);
    setText('');
  };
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
      <button className="icon-btn" title="Talk now (no wake word)" aria-label="Talk now" onClick={onTalkNow} disabled={talkDisabled}>
        🎤
      </button>
    </div>
  );
}
