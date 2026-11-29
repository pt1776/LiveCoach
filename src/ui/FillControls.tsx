interface Props {
  pendingFill: { text: string; replace: boolean } | null;
  canUndo: boolean;
  onYes: () => void;
  onNo: () => void;
  onUndo: () => void;
}

/** "Want me to put that in?" as buttons (the user can also just say yes/no), plus Undo after a fill. */
export function FillControls({ pendingFill, canUndo, onYes, onNo, onUndo }: Props) {
  if (pendingFill) {
    return (
      <div className="fill-ask" role="group" aria-label="Fill the field">
        <span>{pendingFill.replace ? "Replace what's in the field?" : 'Put this in the field?'}</span>
        <button className="pill pill--primary" onClick={onYes}>
          Yes
        </button>
        <button className="pill" onClick={onNo}>
          No
        </button>
      </div>
    );
  }
  if (canUndo) {
    return (
      <div className="fill-undo">
        <button className="link" onClick={onUndo} aria-label="Undo fill">
          ↶ Undo
        </button>
      </div>
    );
  }
  return null;
}

export function PageAccessBanner({ access }: { access: 'ok' | 'none' }) {
  if (access === 'ok') return null;
  return <div className="banner banner--info">I can't see this page (browser pages are off-limits), but I can still answer.</div>;
}
