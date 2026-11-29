import { describe, expect, it } from 'vitest';
import { effectiveApiKey } from './envKey';

describe('effectiveApiKey', () => {
  it('prefers the key saved in Settings', () => {
    expect(effectiveApiKey('settings-key', 'env-key')).toBe('settings-key');
  });
  it('falls back to the build-time key from .env.local', () => {
    expect(effectiveApiKey('', 'env-key')).toBe('env-key');
    expect(effectiveApiKey('  ', 'env-key')).toBe('env-key');
  });
  it('is empty when neither is set', () => {
    expect(effectiveApiKey('', undefined)).toBe('');
  });
});
