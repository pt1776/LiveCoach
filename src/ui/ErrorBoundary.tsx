import { Component, type ReactNode } from 'react';

/** Shows a crash on screen (with a reload button) instead of a blank panel. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error('[ui] panel crashed', error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash">
        <h2>LiveCoach hit an error</h2>
        <pre>{`${error.name}: ${error.message}\n\n${error.stack ?? ''}`}</pre>
        <button onClick={() => location.reload()}>Reload panel</button>
      </div>
    );
  }
}
