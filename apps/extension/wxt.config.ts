import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'ZAssist',
    short_name: 'ZAssist',
    description:
      'Voice-to-text productivity assistant powered by Google Gemini. Record, refine, and insert text into webpages.',
    permissions: ['sidePanel', 'activeTab', 'scripting'],
    host_permissions: [
      'http://localhost:3001/*',
      'http://127.0.0.1:3001/*',
      'http://*/*',
      'https://*/*',
    ],
    action: {
      default_title: 'Open ZAssist',
    },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
