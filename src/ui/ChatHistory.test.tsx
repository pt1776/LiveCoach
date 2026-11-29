// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatHistory } from './ChatHistory';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('ChatHistory', () => {
  it('survives updates when scrollIntoView returns a Promise (newer Chrome)', () => {
    Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as never;
    const { rerender, unmount } = render(<ChatHistory entries={[]} interimUser="" />);
    expect(() => rerender(<ChatHistory entries={[]} interimUser="how do I" />)).not.toThrow();
    expect(() => unmount()).not.toThrow();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });
});

describe('ChatHistory chat detail', () => {
  it('shows the coach markdown under the spoken text', () => {
    Element.prototype.scrollIntoView = vi.fn() as never;
    const { container } = render(
      <ChatHistory entries={[{ id: '1', role: 'coach', source: 'voice', text: "Here's how I'd write the next line.", markdown: '$$2x = 10$$', final: true }]} interimUser="" />,
    );
    expect(container.textContent).toContain("Here's how I'd write the next line.");
    expect(container.querySelector('.bubble .katex')).not.toBeNull();
  });
});
