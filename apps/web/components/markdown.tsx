"use client";

import React, { useMemo } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { cn } from "@/lib/utils";

/**
 * Self-contained Markdown renderer for assessment content (statements,
 * instructions, constraints, samples).
 *
 * Everything is HTML-escaped before any tag is emitted, so raw HTML in
 * authored content can never execute — only the tags this module generates are
 * ever present in the output. Mathematical expressions are rendered with
 * KaTeX, which likewise escapes its own input.
 */

const H = "font-headline text-light-on-surface";
const P = "font-body text-body-md text-light-on-surface-muted leading-relaxed";

const CLASSES = {
  h1: `mt-5 mb-2 text-headline-lg ${H}`,
  h2: `mt-5 mb-2 text-headline-md ${H}`,
  h3: `mt-4 mb-1.5 text-title-lg ${H}`,
  h4: `mt-3 mb-1.5 text-title-md ${H}`,
  h5: `mt-3 mb-1 text-label-lg ${H}`,
  h6: `mt-3 mb-1 text-label-md ${H}`,
  p: `my-2 ${P}`,
  ul: `my-2 list-disc pl-6 flex flex-col gap-1 ${P}`,
  ol: `my-2 list-decimal pl-6 flex flex-col gap-1 ${P}`,
  li: P,
  quote: `my-3 border-l-2 border-light-primary pl-4 py-1 text-light-on-surface-muted italic`,
  hr: "my-4 border-light-outline-subtle",
  link: "text-light-primary underline underline-offset-2",
  codeInline:
    "rounded bg-light-surface-subtle px-1.5 py-0.5 font-mono text-mono-sm text-light-on-surface",
  pre: "my-3 overflow-x-auto rounded-md border border-light-outline-subtle bg-light-surface-subtle p-gutter-md",
  codeBlock: "font-mono text-mono-sm text-light-on-surface whitespace-pre",
  table: "my-3 w-full border-collapse text-left",
  th: "border border-light-outline-subtle bg-light-surface-subtle px-3 py-2 font-label text-label-md text-light-on-surface",
  td: "border border-light-outline-subtle px-3 py-2 font-body text-body-sm text-light-on-surface-muted",
} as const;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMath(expr: string, displayMode: boolean): string {
  const source = expr.trim();
  if (!source) return "";
  try {
    const html = katex.renderToString(source, {
      displayMode,
      throwOnError: false,
      strict: false,
      output: "html",
    });
    return displayMode ? `<div class="my-3 overflow-x-auto">${html}</div>` : html;
  } catch {
    // Fall back to the escaped source so the expression is never lost.
    return `<code class="${CLASSES.codeInline}">${escapeHtml(source)}</code>`;
  }
}

interface RenderContext {
  math: string[];
}

const MATH_TOKEN = (i: number) => `\u0001M${i}\u0001`;
const CODE_TOKEN = (i: number) => `\u0001C${i}\u0001`;

function inline(raw: string, ctx: RenderContext): string {
  let out = escapeHtml(raw);

  // Inline code spans first so their content is never interpreted.
  const code: string[] = [];
  out = out.replace(/`([^`]+)`/g, (_m, body: string) => {
    code.push(`<code class="${CLASSES.codeInline}">${body}</code>`);
    return CODE_TOKEN(code.length - 1);
  });

  // Links (http/https only — no javascript: or data: URLs).
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    `<a href="$2" target="_blank" rel="noopener noreferrer" class="${CLASSES.link}">$1</a>`
  );

  // Inline math before emphasis so `*` inside formulas is not consumed.
  out = out.replace(/\$([^\s$][^$\n]*?[^\s$])\$/g, (_m, expr: string) => {
    ctx.math.push(renderMath(expr, false));
    return MATH_TOKEN(ctx.math.length - 1);
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  out = out.replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>");

  out = out.replace(/\u0001C(\d+)\u0001/g, (_m, i: string) => code[Number(i)]);
  return out;
}

function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").map((c) => c.trim());
}

function isSeparatorRow(line: string): boolean {
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{1,}:?$/.test(c));
}

function isBlockStart(line: string): boolean {
  const t = line.trim();
  if (!t) return true;
  if (/^```/.test(t)) return true;
  if (/^#{1,6}\s/.test(t)) return true;
  if (/^>\s?/.test(t)) return true;
  if (/^([-*+]|\d+[.)])\s+/.test(t)) return true;
  if (/^\$\$/.test(t)) return true;
  if (/^([-*_])\s*\1\s*\1[\s\-*_]*$/.test(t)) return true;
  return false;
}

function renderList(lines: string[], ctx: RenderContext): string {
  const ordered = /^\s*\d+[.)]\s+/.test(lines[0]);
  const items = lines.map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ""));
  const tag = ordered ? "ol" : "ul";
  const cls = ordered ? CLASSES.ol : CLASSES.ul;
  const body = items
    .map((item) => `<li class="${CLASSES.li}">${inline(item, ctx)}</li>`)
    .join("");
  return `<${tag} class="${cls}">${body}</${tag}>`;
}

function renderTable(header: string, body: string[], ctx: RenderContext): string {
  const head = splitRow(header)
    .map((c) => `<th class="${CLASSES.th}">${inline(c, ctx)}</th>`)
    .join("");
  const rows = body
    .map((row) => {
      const cells = splitRow(row)
        .map((c) => `<td class="${CLASSES.td}">${inline(c, ctx)}</td>`)
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");
  return `<div class="overflow-x-auto"><table class="${CLASSES.table}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderBlocks(markdown: string, ctx: RenderContext): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let html = "";
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^\s*```(\S+)?\s*$/);
    if (fence) {
      const language = (fence[1] || "").trim();
      const buffer: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        buffer.push(lines[i]);
        i += 1;
      }
      i += 1; // consume the closing fence
      const label = language
        ? `<span class="mb-2 block font-label text-label-sm text-light-on-surface-subtle">${escapeHtml(language)}</span>`
        : "";
      html += `<div class="${CLASSES.pre}">${label}<pre class="${CLASSES.codeBlock}">${escapeHtml(buffer.join("\n"))}</pre></div>`;
      continue;
    }

    // Display math (single line $$...$$)
    const display = line.match(/^\s*\$\$(.+?)\$\$\s*$/);
    if (display) {
      html += renderMath(display[1], true);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line.trim())) {
      html += `<hr class="${CLASSES.hr}" />`;
      i += 1;
      continue;
    }

    // Heading
    const heading = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      const cls = CLASSES[`h${level}` as keyof typeof CLASSES] as string;
      html += `<h${level} class="${cls}">${inline(heading[2], ctx)}</h${level}>`;
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const buffer: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buffer.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      html += `<blockquote class="${CLASSES.quote}">${renderBlocks(buffer.join("\n"), ctx)}</blockquote>`;
      continue;
    }

    // Table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isSeparatorRow(lines[i + 1])
    ) {
      const header = line;
      i += 2;
      const body: string[] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        body.push(lines[i]);
        i += 1;
      }
      html += renderTable(header, body, ctx);
      continue;
    }

    // Lists
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const buffer: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        buffer.push(lines[i]);
        i += 1;
      }
      html += renderList(buffer, ctx);
      continue;
    }

    // Paragraph
    const paragraph: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    html += `<p class="${CLASSES.p}">${inline(paragraph.join(" "), ctx)}</p>`;
  }

  return html;
}

export function renderMarkdown(markdown: string): string {
  if (!markdown || !markdown.trim()) return "";
  const ctx: RenderContext = { math: [] };
  const html = renderBlocks(markdown, ctx);
  return html.replace(/\u0001M(\d+)\u0001/g, (_m, i: string) => ctx.math[Number(i)] ?? "");
}

export function Markdown({
  content,
  className,
}: {
  content?: string | null;
  className?: string;
}) {
  const html = useMemo(() => (content ? renderMarkdown(content) : ""), [content]);
  if (!html) return null;
  return (
    <div
      className={cn("md-content text-light-on-surface-muted", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
