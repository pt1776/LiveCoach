import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  // Readable stack traces while v0.1 is being tested.
  vite: () => ({ build: { sourcemap: true } }),
  manifest: {
    name: 'LiveCoach',
    description: 'Voice coach that guides you through tasks on any website',
    permissions: ['sidePanel', 'storage'],
    action: { default_title: 'Open LiveCoach' },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
});
