export interface InsertResult {
  ok: boolean;
  targetDescription?: string;
  error?: string;
}

const RESTRICTED_URL_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'edge://',
  'about:',
  'view-source:',
  'https://chromewebstore.google.com',
  'https://chrome.google.com/webstore',
];

function isRestrictedUrl(url: string | undefined): boolean {
  if (!url) return false;
  return RESTRICTED_URL_PREFIXES.some((prefix) => url.startsWith(prefix));
}

/**
 * Self-contained function executed inside the active webpage via chrome.scripting.
 * Keep all helpers inside this function because Chrome serializes it directly.
 */
function insertTextInPage(rawText: string): InsertResult {
  const SUPPORTED_INPUT_TYPES = new Set([
    '',
    'text',
    'search',
    'email',
    'url',
    'tel',
    'password',
  ]);

  function resolveDeepActiveElement(doc: Document): Element | null {
    let current: Element | null = doc.activeElement;
    while (current) {
      if (current instanceof HTMLIFrameElement) {
        try {
          const nested = current.contentDocument?.activeElement;
          if (nested) {
            current = nested;
            continue;
          }
        } catch {
          // Cross-origin iframe; stop traversing.
          return current;
        }
      }
      if (current.shadowRoot?.activeElement) {
        current = current.shadowRoot.activeElement;
        continue;
      }
      break;
    }
    return current;
  }

  function isTextInput(el: Element | null): el is HTMLInputElement {
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.readOnly || el.disabled) return false;
    return SUPPORTED_INPUT_TYPES.has((el.type || '').toLowerCase());
  }

  function isTextArea(el: Element | null): el is HTMLTextAreaElement {
    if (!(el instanceof HTMLTextAreaElement)) return false;
    return !el.readOnly && !el.disabled;
  }

  function isContentEditableElement(el: Element | null): el is HTMLElement {
    return el instanceof HTMLElement && el.isContentEditable;
  }

  function setNativeValue(
    el: HTMLInputElement | HTMLTextAreaElement,
    value: string,
  ): void {
    const prototype =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    if (descriptor?.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function withSpacing(before: string, incoming: string): string {
    if (!before || /\s$/.test(before) || /^\s/.test(incoming)) {
      return incoming;
    }
    return ` ${incoming}`;
  }

  let target = resolveDeepActiveElement(document);
  if (!target || target === document.body || target === document.documentElement) {
    const candidates = Array.from(
      document.querySelectorAll(
        'textarea:not([disabled]):not([readonly]), input:not([disabled]):not([readonly]), [contenteditable="true"], [contenteditable=""]',
      ),
    ).filter((el) => {
      if (!(el instanceof HTMLElement)) return false;
      if (!isTextInput(el) && !isTextArea(el) && !isContentEditableElement(el)) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== 'hidden' &&
        style.display !== 'none'
      );
    });

    if (candidates.length === 1) {
      target = candidates[0];
    }
  }

  if (!target) {
    return {
      ok: false,
      error: 'No focused text field found. Click inside an input box on the page and try again.',
    };
  }

  if (isTextInput(target) || isTextArea(target)) {
    const currentValue = target.value ?? '';
    const start = target.selectionStart ?? currentValue.length;
    const end = target.selectionEnd ?? currentValue.length;
    const before = currentValue.slice(0, start);
    const after = currentValue.slice(end);
    const inserted = withSpacing(before, rawText);
    const nextValue = `${before}${inserted}${after}`;

    target.focus();
    setNativeValue(target, nextValue);

    const caretPos = before.length + inserted.length;
    try {
      target.setSelectionRange(caretPos, caretPos);
    } catch {
      // Some input types (e.g. email) may disallow setSelectionRange in older engines.
    }

    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));

    const label = target instanceof HTMLTextAreaElement ? 'textarea' : `${target.type || 'text'} input`;
    return { ok: true, targetDescription: label };
  }

  if (isContentEditableElement(target)) {
    const doc = target.ownerDocument || document;
    const win = doc.defaultView || window;
    target.focus();

    const selection = win.getSelection();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      if (!target.contains(range.commonAncestorContainer)) {
        const endRange = doc.createRange();
        endRange.selectNodeContents(target);
        endRange.collapse(false);
        selection.removeAllRanges();
        selection.addRange(endRange);
      }
    } else if (selection) {
      const endRange = doc.createRange();
      endRange.selectNodeContents(target);
      endRange.collapse(false);
      selection.removeAllRanges();
      selection.addRange(endRange);
    }

    const prefixNeedsSpace =
      target.textContent &&
      !/\s$/.test(target.textContent) &&
      !/^\s/.test(rawText) &&
      (selection?.anchorOffset ?? 0) > 0;
    const textToInsert = prefixNeedsSpace ? ` ${rawText}` : rawText;

    let insertedViaCommand = false;
    try {
      insertedViaCommand = doc.execCommand('insertText', false, textToInsert);
    } catch {
      insertedViaCommand = false;
    }

    if (!insertedViaCommand) {
      const sel = win.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const textNode = doc.createTextNode(textToInsert);
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        target.append(doc.createTextNode(textToInsert));
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }

    return { ok: true, targetDescription: 'editable area' };
  }

  return {
    ok: false,
    error:
      'Click inside a text input, textarea, or editable field on the active webpage first, then click Insert.',
  };
}

/**
 * Inserts text into the currently focused input, textarea, or contenteditable
 * element in the active Chrome tab.
 */
export async function insertTextIntoActiveTab(text: string): Promise<InsertResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, error: 'There is no transcript text to insert yet.' };
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      return { ok: false, error: 'No active browser tab found.' };
    }

    if (isRestrictedUrl(tab.url)) {
      return {
        ok: false,
        error:
          'Chrome restricts extensions from inserting text on internal browser pages. Use Copy instead.',
      };
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: insertTextInPage,
      args: [trimmed],
    });

    const first = results?.[0]?.result as InsertResult | undefined;
    if (!first) {
      return {
        ok: false,
        error: 'Could not insert text into this page. You can copy it manually instead.',
      };
    }
    return first;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    const lower = message.toLowerCase();
    if (
      lower.includes('chrome://') ||
      lower.includes('edge://') ||
      lower.includes('chrome-extension://') ||
      lower.includes('cannot access contents of url') ||
      lower.includes('extensions gallery')
    ) {
      return {
        ok: false,
        error:
          'Chrome blocks extensions from inserting text on internal browser pages (like chrome://extensions or New Tab). Switch to a normal website (http:// or https://), click inside a text field, and try Insert again—or use Copy Text.',
      };
    }
    return {
      ok: false,
      error:
        message ||
        'Page insertion is not allowed on this tab. Copy the text manually instead.',
    };
  }
}
