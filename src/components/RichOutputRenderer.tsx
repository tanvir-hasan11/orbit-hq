import { Fragment, useState } from 'react';
import { Check, Copy, GitBranch } from 'lucide-react';

interface RichOutputRendererProps {
  text: string;
  className?: string;
}

type Block =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'code'; lang: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'paragraph'; text: string };

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-white/[0.08] font-mono text-[11px] text-[#F2D399]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#7CA2F0] underline hover:text-[#A9C7FF]"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code / mermaid block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().toLowerCase() || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length as 1 | 2 | 3,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:\-|]+\|[\s:\-|]*$/.test(lines[i + 1])
    ) {
      const splitRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      const headers = splitRow(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', text: quoteLines.join(' ') });
      continue;
    }

    // Bullet or numbered list
    if (/^[-*]\s+/.test(trimmed) || /^\d+[.)]\s+/.test(trimmed)) {
      const ordered = /^\d+[.)]\s+/.test(trimmed);
      const items: string[] = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        if (ordered && /^\d+[.)]\s+/.test(t)) {
          items.push(t.replace(/^\d+[.)]\s+/, ''));
          i += 1;
        } else if (!ordered && /^[-*]\s+/.test(t)) {
          items.push(t.replace(/^[-*]\s+/, ''));
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith('```') ||
        /^#{1,3}\s+/.test(next) ||
        next.startsWith('>') ||
        /^[-*]\s+/.test(next) ||
        /^\d+[.)]\s+/.test(next)
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
  }

  return blocks;
}

export function RichOutputRenderer({ text, className = '' }: RichOutputRendererProps) {
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);
  const blocks = parseBlocks(text);

  const handleCopyCode = async (idx: number, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeIdx(idx);
      window.setTimeout(() => setCopiedCodeIdx((p) => (p === idx ? null : p)), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className={`space-y-2.5 text-xs leading-relaxed text-zinc-200 ${className}`}>
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          if (block.level === 1) {
            return (
              <h3 key={idx} className="font-display text-sm font-bold text-white pt-1">
                {renderInline(block.text)}
              </h3>
            );
          }
          return (
            <h4 key={idx} className="font-display text-xs font-semibold text-[#F2D399] pt-0.5">
              {renderInline(block.text)}
            </h4>
          );
        }

        if (block.type === 'quote') {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-[#C9A461] pl-3 py-1 bg-white/[0.03] rounded-r-lg text-zinc-300 italic"
            >
              {renderInline(block.text)}
            </blockquote>
          );
        }

        if (block.type === 'list') {
          const Tag = block.ordered ? 'ol' : 'ul';
          return (
            <Tag
              key={idx}
              className={`space-y-1 pl-4 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
            >
              {block.items.map((item, li) => (
                <li key={li} className="text-zinc-200">
                  {renderInline(item)}
                </li>
              ))}
            </Tag>
          );
        }

        if (block.type === 'table') {
          return (
            <div
              key={idx}
              className="overflow-x-auto rounded-lg border border-white/[0.1] bg-[#090C11]"
            >
              <table className="w-full text-left text-[11px]">
                <thead className="bg-white/[0.04] border-b border-white/[0.08]">
                  <tr>
                    {block.headers.map((h, hi) => (
                      <th key={hi} className="px-2.5 py-1.5 font-semibold text-zinc-200">
                        {renderInline(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {block.rows.map((row, ri) => (
                    <tr key={ri} className="hover:bg-white/[0.02]">
                      {row.map((cell, ci) => (
                        <td key={ci} className="px-2.5 py-1.5 text-zinc-300">
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === 'code') {
          const isMermaid = block.lang === 'mermaid';
          return (
            <div
              key={idx}
              className="rounded-lg border border-white/[0.1] bg-[#080A0F] overflow-hidden"
            >
              <div className="px-2.5 py-1.5 bg-[#111520] border-b border-white/[0.07] flex items-center justify-between text-[10px]">
                <span className="font-mono uppercase tracking-wider text-zinc-400 inline-flex items-center gap-1">
                  {isMermaid && <GitBranch className="w-3 h-3 text-[#C9A461]" />}
                  <span>{isMermaid ? 'Mermaid Architecture Flow' : block.lang}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyCode(idx, block.code)}
                  className="inline-flex items-center gap-1 text-zinc-400 hover:text-white px-1.5 py-0.5 rounded bg-white/[0.05]"
                >
                  {copiedCodeIdx === idx ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="p-2.5 overflow-x-auto font-mono text-[11px] text-emerald-200/90 leading-relaxed">
                <code>{block.code}</code>
              </pre>
            </div>
          );
        }

        return (
          <p key={idx} className="text-zinc-200">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
}
