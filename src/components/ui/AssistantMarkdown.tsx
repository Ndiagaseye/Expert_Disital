import React from 'react';

interface AssistantMarkdownProps {
  content: string;
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches **bold**, *italic*, or `code`
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-[#111827] dark:text-white">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[12px] font-mono text-[#2563EB] dark:text-blue-400"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`${keyPrefix}-i-${idx++}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function isTableDivider(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export function AssistantMarkdown({ content }: AssistantMarkdownProps) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(
        <hr key={`hr-${blockKey++}`} className="my-3 border-slate-200 dark:border-slate-700" />,
      );
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? 'font-display text-base font-bold text-[#111827] dark:text-white mt-4 mb-2 first:mt-0'
          : level === 2
          ? 'font-display text-[15px] font-semibold text-[#111827] dark:text-white mt-4 mb-1.5 first:mt-0'
          : 'text-sm font-semibold text-[#111827] dark:text-white mt-3 mb-1 first:mt-0';
      blocks.push(
        <h3 key={`h-${blockKey++}`} className={cls}>
          {renderInline(text, `h-${blockKey}`)}
        </h3>,
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={`q-${blockKey++}`}
          className="my-2.5 pl-3.5 border-l-2 border-[#2563EB] text-sm text-slate-600 dark:text-slate-300 italic"
        >
          {renderInline(quoteLines.join(' '), `q-${blockKey}`)}
        </blockquote>,
      );
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableDivider(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && !isTableDivider(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const tKey = `tbl-${blockKey++}`;
      blocks.push(
        <div
          key={tKey}
          className="my-3 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700"
        >
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-slate-600 dark:text-slate-300">
              <tr>
                {headers.map((h, hi) => (
                  <th key={`${tKey}-th-${hi}`} className="px-3 py-2 font-semibold whitespace-nowrap">
                    {renderInline(h, `${tKey}-th-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((r, ri) => (
                <tr key={`${tKey}-tr-${ri}`} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                  {headers.map((_, ci) => (
                    <td
                      key={`${tKey}-td-${ri}-${ci}`}
                      className="px-3 py-2 text-slate-700 dark:text-slate-200 tabular-nums"
                    >
                      {renderInline(r[ci] ?? '', `${tKey}-td-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      const ulKey = `ul-${blockKey++}`;
      blocks.push(
        <ul key={ulKey} className="my-2 space-y-1.5 pl-4 list-disc marker:text-[#2563EB]">
          {items.map((item, li) => (
            <li key={`${ulKey}-${li}`} className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {renderInline(item, `${ulKey}-${li}`)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      const olKey = `ol-${blockKey++}`;
      blocks.push(
        <ol key={olKey} className="my-2 space-y-1.5 pl-5 list-decimal marker:font-semibold marker:text-[#2563EB]">
          {items.map((item, li) => (
            <li key={`${olKey}-${li}`} className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {renderInline(item, `${olKey}-${li}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (combine consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s|[-*•]\s|\d+[.)]\s|>\s?|-{3,}|\*{3,})/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    const pKey = `p-${blockKey++}`;
    blocks.push(
      <p key={pKey} className="my-2 text-sm text-slate-700 dark:text-slate-200 leading-relaxed first:mt-0 last:mb-0">
        {renderInline(paraLines.join(' '), pKey)}
      </p>,
    );
  }

  return <div className="space-y-0.5">{blocks}</div>;
}
