// Red-team regression suite for the Strapi-markdown sanitizer.
//
// Threat model: someone with CMS author access (a compromised or malicious
// Strapi account) saves hostile markdown/HTML into a body field. The next
// build would publish it on r3.illinois.gov. renderMarkdown() is the control
// that stops that; this suite runs the payload corpus in
// fixtures/xss-payloads.ts through it and inspects the resulting DOM.
//
// Assertions are made on the parsed DOM, not on the HTML string, so escaped
// text such as `&lt;script&gt;` (harmless) is not confused with a real
// element. The same corpus was also loaded in Chromium during the
// 2026-12-11 audit: no payload executed.

import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderMarkdown } from '../../src/lib/markdown';
import { PAYLOADS } from './fixtures/xss-payloads';

const FORBIDDEN_ELEMENTS = [
  'script', 'object', 'embed', 'meta', 'base', 'link', 'style', 'noscript',
  'form', 'input', 'button', 'select', 'textarea', 'isindex',
];
const URL_ATTRS = ['href', 'src', 'action', 'formaction', 'xlink:href', 'srcset', 'poster', 'data'];
const BAD_SCHEME = /^[\s\u0000-\u001f]*(javascript|vbscript|data:text\/html)/i;
const ARCGIS = /^https:\/\/([a-z0-9-]+\.)?arcgis\.com\//i;

function parse(html: string): Document {
  return new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
}

describe('renderMarkdown — red-team payload corpus', () => {
  it('has a corpus to run', () => {
    expect(PAYLOADS.length).toBeGreaterThan(60);
  });

  for (const [name, payload] of PAYLOADS) {
    it(`neutralises: ${name}`, () => {
      const doc = parse(renderMarkdown(payload));
      const all = [...doc.body.querySelectorAll('*')];

      // 1. No element that can execute, redirect, restyle or collect input.
      for (const tag of FORBIDDEN_ELEMENTS) {
        expect(doc.body.querySelector(tag), `<${tag}> survived`).toBeNull();
      }

      for (const el of all) {
        for (const attr of [...el.attributes]) {
          // 2. No inline event handlers.
          expect(attr.name.toLowerCase().startsWith('on'), `${attr.name} on <${el.tagName}>`).toBe(false);
          // 3. No script-capable URL schemes.
          if (URL_ATTRS.includes(attr.name.toLowerCase())) {
            expect(BAD_SCHEME.test(attr.value), `${attr.name}="${attr.value}"`).toBe(false);
          }
        }
        // 4. No srcdoc, no clobbering handles.
        expect(el.hasAttribute('srcdoc')).toBe(false);
        expect(el.hasAttribute('name')).toBe(false);
        // 5. No element lifted out of the page flow, and no style-triggered
        //    fetch. Read from the parsed declaration, not the attribute text:
        //    `position/**/:fixed` and `\70osition:fixed` are position:fixed too.
        const style = (el as HTMLElement).style as CSSStyleDeclaration | undefined;
        // Elements with no CSSOM (MathML) must carry no style attribute at all.
        if (!style) expect(el.hasAttribute('style'), `style on <${el.tagName}>`).toBe(false);
        for (const prop of style ? ['position', 'top', 'right', 'bottom', 'left', 'z-index', 'transform', 'background-image'] : []) {
          expect(style!.getPropertyValue(prop), `${prop} on <${el.tagName}>`).toBe('');
        }
      }

      // 6. Any iframe left standing points at ArcGIS over https.
      for (const frame of doc.body.querySelectorAll('iframe')) {
        expect(frame.getAttribute('src') ?? '').toMatch(ARCGIS);
      }
    });
  }
});

describe('renderMarkdown — legitimate content still renders', () => {
  it('keeps an ArcGIS StoryMap iframe', () => {
    const doc = parse(renderMarkdown('<iframe src="https://storymaps.arcgis.com/stories/abc" height="800px"></iframe>'));
    expect(doc.querySelector('iframe')?.getAttribute('src')).toBe('https://storymaps.arcgis.com/stories/abc');
  });

  it('keeps harmless inline styles that authored content relies on', () => {
    const doc = parse(renderMarkdown('<p style="margin-left: 40px">indented</p><div style="overflow-x:auto;">t</div>'));
    expect(doc.querySelector('p')?.getAttribute('style')).toBe('margin-left: 40px;');
    expect(doc.querySelector('div')?.getAttribute('style')).toBe('overflow-x: auto;');
  });

  it('keeps the allowed part of a mixed style and drops the rest', () => {
    const doc = parse(renderMarkdown('<p style="color: red; position: fixed; top: 0; font-size: 2em">x</p>'));
    expect(doc.querySelector('p')?.getAttribute('style')).toBe('color: red; font-size: 2em;');
  });

  it('keeps ordinary links, images, tables and headings', () => {
    const doc = parse(
      renderMarkdown('## Title\n\n[a link](https://example.com/x.pdf)\n\n![alt](https://example.com/i.png)\n\n| a | b |\n|---|---|\n| 1 | 2 |'),
    );
    expect(doc.querySelector('h2')?.textContent).toBe('Title');
    expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com/x.pdf');
    expect(doc.querySelector('img')?.getAttribute('alt')).toBe('alt');
    expect(doc.querySelectorAll('td').length).toBe(2);
  });
});
