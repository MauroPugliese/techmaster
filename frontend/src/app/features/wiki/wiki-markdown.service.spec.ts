import { SecurityContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DomSanitizer } from '@angular/platform-browser';
import { WikiMarkdownService } from './wiki-markdown.service';

function render(markdown: string) {
  const result = TestBed.inject(WikiMarkdownService).renderMarkdown(markdown);
  const page = document.createElement('div');
  page.innerHTML = TestBed.inject(DomSanitizer).sanitize(SecurityContext.HTML, result.safeHtml) || '';
  return { ...result, page };
}

describe('Wiki articles', () => {
  it('shows tables, with the formatting inside the cells', () => {
    const { page } = render('| Part | Qty |\n|---|---|\n| **O-Ring** | 2 |');
    const cells = Array.from(page.querySelectorAll('.wiki-table-scroll td')).map(td => td.innerHTML);
    expect(cells).toEqual(['<strong>O-Ring</strong>', '2']);
  });

  it('builds the table of contents and keeps repeated headings apart', () => {
    const { toc } = render('# Start\n\n## Check\n\ntext\n\n## Check');
    expect(toc.map(h => [h.text, h.level])).toEqual([['Start', 1], ['Check', 2], ['Check', 2]]);
    expect(new Set(toc.map(h => h.id)).size).toBe(3);
  });

  it('leaves diagrams to be drawn later and drops scripts', () => {
    const { page, hasMermaid } = render('```mermaid\nflowchart LR\n A --> B\n```\n\n<script>alert(1)</script><img src=x onerror=alert(1)>');
    expect(hasMermaid).toBe(true);
    expect(page.querySelector('.wiki-mermaid-host')).not.toBeNull();
    expect(page.innerHTML).not.toMatch(/<script|onerror/);
  });
});
