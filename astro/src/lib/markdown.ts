// astro/src/lib/markdown.ts
//
// Build-time Markdown → HTML for Strapi body fields. Mirrors the markdown-it
// config from the old Nuxt build (anchorLinks + attrs), then runs DOMPurify
// to enforce the same iframe whitelist the Nuxt site enforced (March 2026
// red-team mitigation: only ArcGIS hosts allowed in iframe src).

// Note: with `html: true`, markdown-it passes raw HTML through verbatim but
// does NOT process Markdown inside HTML block elements. `<div>**bold**</div>`
// renders literally — the `**` is not converted. Strapi content authors
// should pick one syntax per region, not mix.

import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import attrs from 'markdown-it-attrs';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { getCmsImage } from './cmsImage';

const md = new MarkdownIt({ html: true, linkify: true, typographer: false })
  .use(attrs)
  .use(anchor, { permalink: false });

// jsdom, not happy-dom: DOMPurify only supports jsdom on the server, and from
// DOMPurify 3.4.18 on a happy-dom window makes `sanitize()` a silent no-op —
// `<script>` and `on*` attributes pass through and no hook below runs. Do not
// swap this back without re-running tests/unit/markdown.test.ts.
const { window } = new JSDOM('');
const DOMPurify = createDOMPurify(window);

// Path anchor `\/` is intentional — bare `https://arcgis.com` (no path) is
// rejected because a valid embed URL always has a path component.
const ARCGIS_PATTERN = /^https:\/\/(?:[a-z0-9-]+\.)?arcgis\.com\//i;
const ARCGIS_STORYMAPS_PATTERN = /^https:\/\/storymaps\.arcgis\.com\//i;

DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
  if (data.attrName === 'src' && _node.nodeName === 'IFRAME') {
    const src = data.attrValue ?? '';
    if (!ARCGIS_PATTERN.test(src) && !ARCGIS_STORYMAPS_PATTERN.test(src)) {
      data.keepAttr = false;
    }
  }
});

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName === 'IFRAME' && !(node as Element).getAttribute('src')) {
    node.parentNode?.removeChild(node);
  }
});

// Inline `style` stays allowed — authored content uses it for indents, font
// sizes and scrollable tables — but only for an allow-list of layout-neutral
// properties. Anything that can lift an element out of the page flow
// (`position`, `inset`, `top`…, `z-index`, `transform`) or fetch a resource
// (`background-image: url(…)`) is dropped: a `position: fixed` link stretched
// over the viewport turns every click on the page into a click on that link,
// with no script involved.
//
// The check runs on the PARSED declaration (jsdom's CSSOM), never on the raw
// attribute text. A regex over the text is bypassable — `position/**/:fixed`
// and `\70osition:fixed` are both `position: fixed` to a browser — whereas
// the CSSOM has already resolved comments and escapes into property names.
// Registered before the iframe hook below, which adds its own style after.
const ALLOWED_STYLE_PROPERTY = new RegExp(
  '^(?:' +
    [
      'margin(?:-(?:top|right|bottom|left))?',
      'padding(?:-(?:top|right|bottom|left))?',
      '(?:min-|max-)?(?:width|height)',
      'text-align(?:-all|-last)?',
      'text-indent',
      'text-decoration(?:-line|-style|-color|-thickness)?',
      'font-(?:size|weight|style)',
      'line-height',
      'color',
      'background-color',
      'border(?:-(?:top|right|bottom|left))?-(?:width|style|color)',
      'border-(?:collapse|spacing)',
      'border-(?:top|bottom)-(?:left|right)-radius',
      'overflow(?:-x|-y)?',
      'vertical-align',
      'white-space',
      'float',
      'clear',
      'display',
      'list-style-type',
      'table-layout',
    ].join('|') +
    ')$',
);
const UNSAFE_STYLE_VALUE = /url\(|expression\(|[\\<>]/i;

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  const el = node as HTMLElement;
  if (!el.hasAttribute?.('style')) return;
  const decl = el.style as CSSStyleDeclaration | undefined;
  // MathML (and anything else with no CSSOM in jsdom) cannot be checked, so
  // it gets no inline style at all.
  if (!decl) {
    el.removeAttribute('style');
    return;
  }
  const names: string[] = [];
  for (let i = 0; i < decl.length; i++) names.push(decl.item(i));
  for (const name of names) {
    if (!ALLOWED_STYLE_PROPERTY.test(name) || UNSAFE_STYLE_VALUE.test(decl.getPropertyValue(name))) {
      decl.removeProperty(name);
    }
  }
  // Re-serialise from the parsed declaration, so nothing the parser did not
  // understand (and a browser might) survives in the attribute text.
  const safe = decl.cssText.trim();
  if (safe) el.setAttribute('style', safe);
  else el.removeAttribute('style');
});

// The HTML iframe width/height attributes accept a non-negative integer only,
// not a CSS length. Strapi-authored markup carries `height="1500px"`, which
// (a) is invalid for the attribute, and (b) doesn't bind a CSS box dimension
// — so the iframe reflows when its cross-origin content loads, producing
// CLS ~0.20 on mobile cold loads. Two fixes here:
//   1. Strip the `px` unit from width/height so the attribute parses as an
//      integer (still useful for browsers that read the attribute).
//   2. Promote the height to an inline `style` so the iframe box is
//      reserved by CSS at parse time, before the iframe's content arrives.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IFRAME') return;
  const el = node as Element;
  for (const attr of ['width', 'height']) {
    const v = el.getAttribute(attr);
    if (v && /^\d+px$/i.test(v)) el.setAttribute(attr, v.replace(/px$/i, ''));
  }
  const w = el.getAttribute('width');
  const h = el.getAttribute('height');
  const parts: string[] = ['width: 100%', 'max-width: 100%'];
  if (h && /^\d+$/.test(h)) parts.push(`height: ${h}px`);
  else if (w === '100%') parts.push('aspect-ratio: 4 / 3');
  // The style allow-list hook above re-serialises with a trailing `;`.
  const existing = el.getAttribute('style')?.trim().replace(/;+$/, '');
  el.setAttribute('style', existing ? `${existing}; ${parts.join('; ')}` : parts.join('; '));
});

// Normalize internal route links to a trailing slash so Strapi-body content
// honours the site's `trailingSlash: 'always'` policy — a non-slash internal
// link 404s on `astro dev` and forces a 301 hop in production. Only clean
// route paths are touched; `/`, `//host` (protocol-relative), query strings,
// fragments, file links (e.g. `/x.pdf`), and already-slashed paths are left
// untouched.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'A') return;
  const el = node as Element;
  const href = el.getAttribute('href');
  if (href && /^\/[a-z0-9][a-z0-9/_-]*$/i.test(href) && !href.endsWith('/')) {
    el.setAttribute('href', `${href}/`);
  }
});

// Rewrite Strapi body-image URLs to the build-time WebP variants generated
// by scripts/fetch-cms-images.mjs. Original URL is preserved verbatim when
// the manifest has no entry (transient Strapi outage during prebuild, or a
// brand-new image authored after the last build) — the site keeps working,
// just loses the WebP win until the next deploy.
//
// Width/height: respect the author's intent (Strapi-authored width="750" is
// usually a display constraint), but fill in the missing dimension from the
// manifest's intrinsic aspect ratio so the browser reserves the correct
// box and CLS stays at zero. Naive "just set both to manifest values" would
// override author-set widths and blow up layouts; naive "set whichever is
// missing to manifest intrinsic" would produce wrong aspects when the
// author overrode one dimension. Compute the missing one proportionally.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return;
  const el = node as Element;
  const src = el.getAttribute('src');
  if (!src) return;
  const entry = getCmsImage(src);
  if (!entry) return;
  el.setAttribute('src', entry.src);
  el.setAttribute('srcset', entry.srcset);

  const authorW = el.getAttribute('width');
  const authorH = el.getAttribute('height');
  if (!authorW && !authorH) {
    el.setAttribute('width', String(entry.width));
    el.setAttribute('height', String(entry.height));
  } else if (authorW && !authorH) {
    const w = Number.parseInt(authorW, 10);
    if (Number.isFinite(w) && w > 0) {
      el.setAttribute('height', String(Math.round((entry.height / entry.width) * w)));
    }
  } else if (!authorW && authorH) {
    const h = Number.parseInt(authorH, 10);
    if (Number.isFinite(h) && h > 0) {
      el.setAttribute('width', String(Math.round((entry.width / entry.height) * h)));
    }
  }
});

// Strapi-authored body images ship without performance attributes by default.
// Inject `loading="lazy"` and `decoding="async"` on any <img> that lacks them
// so long body pages (/resources/, /documentation/) don't eager-fetch
// below-the-fold images. Explicit author values are preserved — an LCP
// candidate in markdown that opts into `loading="eager"` keeps it.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName !== 'IMG') return;
  const el = node as Element;
  if (!el.hasAttribute('loading')) el.setAttribute('loading', 'lazy');
  if (!el.hasAttribute('decoding')) el.setAttribute('decoding', 'async');
});

// Form controls have no place in a CMS body, and DOMPurify keeps them by
// default. Left in, a compromised author account could publish a working
// "sign in" form that posts to another site — phishing with no script, on a
// .gov page. The site's own forms (contact, 404 search) are components, not
// markdown, so nothing legitimate is lost.
const FORBIDDEN_TAGS = [
  'form', 'input', 'button', 'select', 'option', 'optgroup', 'textarea',
  'fieldset', 'legend', 'label', 'datalist', 'output',
];

/** Convert Markdown to safe HTML. Strapi-body content goes through here.
 * Iframes are restricted to ArcGIS hosts (storymaps.arcgis.com or any
 * subdomain of arcgis.com). All other iframes are stripped. Form controls
 * are stripped, and inline styles are reduced to an allow-list of properties. */
export function renderMarkdown(input: string): string {
  if (!input) return '';
  const rendered = md.render(input);
  return DOMPurify.sanitize(rendered, {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allow', 'allowfullscreen', 'frameborder', 'loading', 'title'],
    FORBID_TAGS: FORBIDDEN_TAGS,
    FORBID_ATTR: ['formaction', 'srcdoc'],
  });
}
