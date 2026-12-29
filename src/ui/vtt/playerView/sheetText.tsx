/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { cleanLibraryHtmlText } from "../../../domain/content/libraryPresentation";
import { cleanMarkdownText } from "../../../core/utils/markdownText";

// Split heading lines using the original character offsets. In particular, a
// dice/effect range may begin or end inside a heading.
export function rulesTextSections(text: string) {
  const sections: { start: number; end: number; level?: number }[] = [];
  let start = 0;
  for (const match of text.matchAll(/^[ \t]{0,3}(#{1,6})[ \t]+([^\r\n]+?)[ \t]*$/gm)) {
    const index = match.index!;
    if (index > start) sections.push({ start, end: index });
    const headingStart = index + match[0].indexOf(match[2], match[0].indexOf(match[1]) + match[1].length);
    const heading = match[2].replace(/[ \t]+#+$/, '');
    sections.push({ start: headingStart, end: headingStart + heading.length, level: match[1].length });
    start = index + match[0].length;
  }
  if (start < text.length) sections.push({ start, end: text.length });
  return sections;
}

export function renderRulesText(value: string, options: { cleanHtml?: boolean; headings?: boolean } = {}): ComponentChildren {
  // Chat uses the default literal mode; authored rules opt into headings.
  if (options.headings ?? options.cleanHtml) {
    return rulesTextSections(value).map(({ start, end, level }) => {
      const content = renderRulesText(value.slice(start, end), { ...options, headings: false });
      return level ? <strong key={start} role="heading" aria-level={level}>{content}</strong> : content;
    });
  }
  const displayValue = options.cleanHtml ? cleanLibraryHtmlText(value, { trim: false }) : value;
  const cleanValue = cleanMarkdownText(displayValue, { emphasizeLinks: true, trim: false });
  const parts = cleanValue.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, index) => {
    if (!part) return null;
    if (part.startsWith("***") && part.endsWith("***")) {
      return (
        <strong key={index}>
          <em>{part.slice(3, -3)}</em>
        </strong>
      );
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

export function cleanRulesTextForInlineMacros(value: string): string {
  return cleanMarkdownText(value, { stripEmphasis: true });
}
