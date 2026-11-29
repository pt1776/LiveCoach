import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  // Readable stack traces while v0.1 is being tested.
  // GEMINI_ exposes GEMINI_API_KEY from .env.local to the build (see src/core/envKey.ts).
  vite: () => ({ build: { sourcemap: true }, envPrefix: ['WXT_', 'VITE_', 'GEMINI_'] }),
  manifest: {
    name: 'LiveCoach',
    description: 'Voice coach that guides you through tasks on any website',
    permissions: ['sidePanel', 'storage', 'scripting', 'tabs'],
    // v0.2: read the page, take screenshots, point and fill on any site.
    host_permissions: ['<all_urls>'],
    action: { default_title: 'Open LiveCoach' },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
});
