export interface ActiveWindowContext {
  title: string;
  processName: string;
}

export interface OfflineRefineResult {
  refinedText: string;
  contextMode: 'technical' | 'prose';
}

const TECH_APP_PATTERN =
  /code|cursor|windsurf|powershell|windowsterminal|wt|cmd|bash|ubuntu|jetbrains|webstorm|pycharm|intellij|rider|clion|devenv|postman|warp|alacritty|wezterm|notepad\+\+|sublime/i;

const TECH_TERMS: Array<[RegExp, string]> = [
  [/\bapi\b/gi, 'API'],
  [/\bapis\b/gi, 'APIs'],
  [/\bjson\b/gi, 'JSON'],
  [/\bsql\b/gi, 'SQL'],
  [/\bhttp\b/gi, 'HTTP'],
  [/\bhttps\b/gi, 'HTTPS'],
  [/\burl\b/gi, 'URL'],
  [/\bcli\b/gi, 'CLI'],
  [/\bui\b/gi, 'UI'],
  [/\bux\b/gi, 'UX'],
  [/\bsdk\b/gi, 'SDK'],
  [/\bnpm\b/gi, 'npm'],
  [/\bnode\.?js\b/gi, 'Node.js'],
  [/\btypescript\b/gi, 'TypeScript'],
  [/\bjavascript\b/gi, 'JavaScript'],
  [/\breact\b/gi, 'React'],
  [/\belectron\b/gi, 'Electron'],
  [/\bsupabase\b/gi, 'Supabase'],
  [/\bgemini\b/gi, 'Gemini'],
  [/\bwhisper\b/gi, 'Whisper'],
  [/\bgithub\b/gi, 'GitHub'],
  [/\bgit\b/gi, 'git'],
  [/\bdot env\b/gi, '.env'],
  [/\bdot exe\b/gi, '.exe'],
  [/\bdot json\b/gi, '.json'],
  [/\bdot tsx\b/gi, '.tsx'],
  [/\bdot ts\b/gi, '.ts'],
  [/\bdot sql\b/gi, '.sql'],
];

export function isTechnicalContext(ctx?: ActiveWindowContext | null): boolean {
  if (!ctx) return false;
  return (
    TECH_APP_PATTERN.test(ctx.processName) ||
    TECH_APP_PATTERN.test(ctx.title)
  );
}

function stripFillers(text: string): string {
  let out = text
    // Multi-word conversational fillers at clause boundaries
    .replace(/\b(?:you know|i mean|sort of|kind of|basically|actually|literally)\b[,\s]*/gi, ' ')
    // Hesitation sounds
    .replace(/\b(?:um+|uh+|uhm+|erm+|er+|ah+|hmm+)\b[,\s]*/gi, ' ')
    // Leading "like," or ", like," filler
    .replace(/(?:^|,\s*)\blike\b(?:\s*,|\s+)/gi, ' ')
    // Immediate word stutters ("the the", "I I")
    .replace(/\b([a-z]{1,12})\s+\1\b/gi, '$1');

  // Clean stray punctuation left after removing fillers
  out = out
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/^[\s,;:-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return out;
}

function normalizeSentenceCase(text: string): string {
  if (!text) return '';

  let out = text
    // Capitalize standalone pronoun "I" and contractions
    .replace(/\bi\b/g, 'I')
    .replace(/\bi'm\b/gi, "I'm")
    .replace(/\bi'll\b/gi, "I'll")
    .replace(/\bi've\b/gi, "I've")
    .replace(/\bi'd\b/gi, "I'd");

  // Capitalize start of text and after terminal punctuation
  out = out.replace(/(^\s*[a-z])|([.!?]\s+[a-z])/g, (match) =>
    match.toUpperCase(),
  );

  if (!/[.!?]$/.test(out)) {
    out = `${out}.`;
  }

  return out;
}

/**
 * Offline, zero-latency transcript refiner with foreground-window awareness.
 */
export function refineTranscriptOffline(
  rawText: string,
  activeContext?: ActiveWindowContext | null,
): OfflineRefineResult {
  const technical = isTechnicalContext(activeContext);
  const cleaned = stripFillers(rawText.trim());

  if (!cleaned) {
    return {
      refinedText: rawText.trim(),
      contextMode: technical ? 'technical' : 'prose',
    };
  }

  let refined = normalizeSentenceCase(cleaned);

  if (technical) {
    for (const [pattern, replacement] of TECH_TERMS) {
      refined = refined.replace(pattern, replacement);
    }
    // Format spoken "localhost 3001" or "port 3001" cleanly
    refined = refined.replace(/\blocalhost\s+(\d{2,5})\b/gi, 'localhost:$1');
  }

  return {
    refinedText: refined,
    contextMode: technical ? 'technical' : 'prose',
  };
}

const ACTION_CUE_PATTERN =
  /\b(need to|have to|must|should|will|going to|todo|to-do|action item|follow up|make sure|remember to|send|fix|update|create|build|check|schedule|review|deploy|test)\b/i;

/**
 * Formats raw long-form Notetaker transcripts into structured headings,
 * bullet points, action items, and key takeaways completely offline.
 */
export function structureNotesOffline(rawNotes: string): string {
  const cleaned = stripFillers(
    rawNotes
      .replace(/\[\d{2}:\d{2}(?::\d{2})?\]\s*/g, '')
      .replace(/\r?\n+/g, ' '),
  );

  if (!cleaned) {
    return '';
  }

  const rawSentences = cleaned
    .split(/(?<=[.!?])\s+|(?:\s*;\s*)/)
    .map((s) => normalizeSentenceCase(s.trim()))
    .filter((s) => s.length > 2);

  if (rawSentences.length === 0) {
    return normalizeSentenceCase(cleaned);
  }

  const actionItems: string[] = [];
  const keyNotes: string[] = [];

  for (const sentence of rawSentences) {
    if (ACTION_CUE_PATTERN.test(sentence)) {
      actionItems.push(sentence);
    } else {
      keyNotes.push(sentence);
    }
  }

  const sections: string[] = ['## Key Takeaways'];
  const takeaways = (keyNotes.length > 0 ? keyNotes : rawSentences).slice(0, 3);
  for (const item of takeaways) {
    sections.push(`- ${item}`);
  }

  if (keyNotes.length > 3) {
    sections.push('', '## Organized Notes');
    for (const item of keyNotes.slice(3)) {
      sections.push(`- ${item}`);
    }
  }

  if (actionItems.length > 0) {
    sections.push('', '## Action Items');
    for (const item of actionItems) {
      sections.push(`- [ ] ${item}`);
    }
  }

  return sections.join('\n');
}
