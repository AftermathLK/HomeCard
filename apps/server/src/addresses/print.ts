import { PDFDocument } from 'pdf-lib';
import { fitMailingBlocks, mailingCss, mailingFontFaces, mailingPageHtml, type MailingFonts, type MailingLayout } from '@homecard/shared';
import { inlineFontCss } from '../fonts/fonts';
import { withContext } from '../render/browser';
import { scrubPdf } from '../render/privacy';

/**
 * Envelope and label PDFs. They hold other people's addresses, so they are made in memory when
 * asked for and sent straight back: nothing is written to the exports folder or anywhere else.
 * The page is built here from escaped text with the fonts inlined, and is not allowed to fetch
 * anything.
 */

const n = (v: number) => Math.round(v * 10000) / 10000;

/** The whole print as one HTML document: one .hcm-page per PDF page. */
export function mailingHtml(L: MailingLayout, css: string): string {
  const pages = L.pages.map((_, i) => mailingPageHtml(L, i)).join('');
  return (
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    `@page{size:${n(L.pageW)}in ${n(L.pageH)}in;margin:0}html,body{margin:0;padding:0;background:#fff}` +
    '.hcm-page{break-after:page}.hcm-page:last-child{break-after:auto}\n' +
    `${css}</style></head><body>${pages}</body></html>`
  );
}

export interface MailingPdf {
  bytes: Uint8Array;
  pages: number;
  /** Blocks whose text didn't fit even wrapped at the smallest size (cut off). */
  overflow: number;
  missingFonts: string[];
}

// fitMailingBlocks runs inside the page from its source text. tsx (tests, dev) wraps named
// functions in __name(); the stub keeps that working there.
const FIT = `(function(){var __name=function(f){return f};return (${fitMailingBlocks.toString()})(document)})()`;
const LOAD_FONTS =
  'Promise.all(Array.from(document.fonts).map(function(f){return f.load().catch(function(){return null})})).then(function(){return document.fonts.ready}).then(function(){return true})';

export async function renderMailingPdf(L: MailingLayout, fonts: MailingFonts): Promise<MailingPdf> {
  const { css: fontCss, missing } = await inlineFontCss(mailingFontFaces(fonts));
  const html = mailingHtml(L, `${fontCss}\n${mailingCss(fonts)}`);
  const viewport = { width: Math.ceil(L.pageW * 96), height: Math.ceil(L.pageH * 96) };
  return withContext(1, viewport, '', async (ctx) => {
    const page = await ctx.newPage();
    await page.route('**/*', (r) => r.abort());
    await page.setContent(html, { waitUntil: 'load', timeout: 60_000 });
    await page.evaluate(LOAD_FONTS);
    const overflow = Number(await page.evaluate(FIT)) || 0;
    const pdf = await page.pdf({
      width: `${n(L.pageW)}in`,
      height: `${n(L.pageH)}in`,
      printBackground: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
      preferCSSPageSize: false,
      tagged: false,
      outline: false,
    });
    // Chromium stamps Creator, Producer and dates: keep only the title.
    const doc = await PDFDocument.load(pdf, { updateMetadata: false });
    scrubPdf(doc, L.title);
    const bytes = await doc.save({ useObjectStreams: false });
    return { bytes, pages: doc.getPageCount(), overflow, missingFonts: missing };
  });
}
