import { Component, type ReactNode } from 'react';

interface Caught {
  error: Error;
  componentStack: string;
}

/** Shows crashes on screen (all of them, first first, with component stacks) instead of a blank panel. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { crashed: boolean; caught: Caught[] }> {
  override state = { crashed: false, caught: [] as Caught[] };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  override componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error('[ui] panel crashed', error, info.componentStack);
    this.setState((s) => ({ caught: [...s.caught, { error, componentStack: info.componentStack ?? '' }] }));
  }

  override render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <div className="crash">
        <h2>LiveCoach hit an error</h2>
        {this.state.caught.map(({ error, componentStack }, i) => (
          <pre key={i}>{`#${i + 1} ${error.name}: ${error.message}\n\nComponents:${componentStack}\n\n${error.stack ?? ''}`}</pre>
        ))}
        <button onClick={() => location.reload()}>Reload panel</button>
      </div>
    );
  }
}
