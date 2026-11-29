/**
 * Gemini key baked in at build time from .env.local (GEMINI_API_KEY), for local single-user builds.
 * It ends up inside .output/, so that folder must never be shared or published.
 */
export const BUILD_GEMINI_KEY: string | undefined = import.meta.env.GEMINI_API_KEY;

/** The key saved in Settings wins; otherwise the build-time key. */
export function effectiveApiKey(settingsKey: string, buildKey: string | undefined): string {
  return settingsKey.trim() || buildKey?.trim() || '';
}
