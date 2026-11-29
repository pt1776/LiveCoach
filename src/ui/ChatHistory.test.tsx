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
