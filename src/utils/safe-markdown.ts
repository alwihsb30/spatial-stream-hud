import { Marked, Tokens } from 'marked';

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSafeUrl(rawHref: string | null | undefined): boolean {
  if (!rawHref) return false;
  const trimmed = rawHref.trim();
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed, 'https://example.invalid');
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    );
  } catch {
    return false;
  }
}

// Guardrail 4: 100% DOM-free safe marked renderer (shared by Worker & Main Thread)
const safeMarked = new Marked();
safeMarked.use({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag): string {
      return escapeHtml(text);
    },
    link({ href, title, tokens }: Tokens.Link): string {
      const inner = this.parser.parseInline(tokens);
      if (!isSafeUrl(href)) {
        return `<span class="unsafe-link">[BLOCKED_URI: ${inner}]</span>`;
      }
      const safeHref = escapeHtml(href);
      const safeTitle = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${safeHref}"${safeTitle} target="_blank" rel="noopener noreferrer">${inner}</a>`;
    },
    image({ href, text }: Tokens.Image): string {
      const alt = escapeHtml(text || 'image');
      if (!isSafeUrl(href)) {
        return `<span>[BLOCKED_IMG: ${alt}]</span>`;
      }
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">[MEDIA: ${alt}]</a>`;
    },
    code({ text, lang }: Tokens.Code): string {
      const cleanLang = escapeHtml((lang || 'TEXT').trim() || 'TEXT');
      const lines = text.split('\n').length;
      return (
        `<div class="hud-codeblock">` +
        `<div class="hud-codeblock__bar">` +
        `<span class="hud-codeblock__lang">${cleanLang} // ${lines}L</span>` +
        `<button type="button" class="hud-codeblock__copy" data-copy-code="true" data-tactile="true">COPY // BUF</button>` +
        `</div>` +
        `<pre><code>${escapeHtml(text)}</code></pre>` +
        `</div>`
      );
    }
  }
});

export function splitMarkdownBlocks(src: string): { committed: string[]; tail: string } {
  const lines = src.split('\n');
  const committed: string[] = [];
  let blockLines: string[] = [];
  let inFence = false;
  let fenceChar = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const ch = trimmed.slice(0, 3);
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (fenceChar === ch) {
        inFence = false;
        fenceChar = '';
      }
    }

    blockLines.push(line);

    const isBlank = trimmed.length === 0;
    const isTableNext = i + 1 < lines.length && lines[i + 1].trimStart().startsWith('|');
    if (!inFence && isBlank && blockLines.length > 1 && !isTableNext && i < lines.length - 1) {
      const blockText = blockLines.join('\n').trim();
      if (blockText) {
        committed.push(blockText);
      }
      blockLines = [];
    }
  }

  return {
    committed,
    tail: blockLines.join('\n')
  };
}

export function renderMarkdownSafe(md: string): string {
  if (!md.trim()) return '';
  return safeMarked.parse(md, { async: false });
}

export function renderArtifactSafe(
  kind: 'CODE' | 'TABLE' | 'DOCUMENT' | 'CONFIG',
  language: string,
  content: string
): string {
  const trimmed = content.trim();
  if (!trimmed) return '';
  if (kind === 'CODE' || kind === 'CONFIG') {
    if (trimmed.startsWith('```') && trimmed.endsWith('```')) {
      return renderMarkdownSafe(trimmed);
    }
    const fence = trimmed.includes('```') ? '````' : '```';
    const lang = (language || (kind === 'CONFIG' ? 'json' : 'text')).replace(/[^a-z0-9_+-]/gi, '');
    return renderMarkdownSafe(`${fence}${lang}\n${trimmed}\n${fence}`);
  }
  return renderMarkdownSafe(trimmed);
}
