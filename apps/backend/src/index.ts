import { createApp } from './app.js';
import { config, isGeminiConfigured, isSupabaseConfigured } from './config.js';

const app = createApp();

app.listen(config.port, () => {
  console.log(`ZAssist backend listening on http://localhost:${config.port}`);
  console.log(`- Gemini configured: ${isGeminiConfigured()} (model: ${config.geminiModel})`);
  console.log(`- Supabase configured: ${isSupabaseConfigured()}`);
});
