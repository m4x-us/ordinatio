// ===========================================
// CMS TEMPLATES — PAGE RENDERER
// ===========================================
// The main rendering pipeline:
// PageData → resolveTheme → render sections
// → documentWrapper → inline critical CSS
// → RenderedPage
// ===========================================

import type { PageData } from '../ssg/builder';
import type { RenderedPage, RenderPageOptions, PageMeta, SectionContext, ImageOptions } from './types';
import { getTemplate } from './registry';
import { getSection } from './sections/types';
import { resolveSlotRenderProps } from './look-words';
import { resolveTheme } from './theme';
import { buildCriticalCSS } from './critical-css';
import { sanitizePageCustomCss } from './sanitize-page-css';
import { escapeHtml } from './image-utils';

// A name or message that could end an HTML comment early would let markup follow it.
const inComment = (text: string): string => text.replace(/--/g, '- -').replace(/>/g, '&gt;');
import { buildEditorOverlayKit, wrapSlotForEditing, buildAddSectionZone } from '../editor/overlay-kit';
import { cmsError } from '../errors';

// ----- Default Asset Resolver -----

const defaultResolveAsset = (assetId: string, _options?: ImageOptions): string => {
  return `/assets/${assetId}`;
};

// ----- OG Image Absolutization -----

/**
 * The Open Graph protocol requires og:image to be a fully-qualified
 * absolute URL — crawlers do not resolve relative paths. An editor-pasted
 * ogImageUrl is normally already absolute; resolveAsset's real production
 * implementation can return a relative fallback path (e.g.
 * `/api/cms/assets/{id}`) for any asset not yet resolvable to a real CDN
 * URL. Passes an already-absolute URL through untouched (no double-
 * prefixing) — including protocol-relative (`//host/img.jpg`), which
 * browsers/crawlers already resolve against the current page's scheme;
 * prefixing baseUrl in front of one would produce a broken
 * `https://site.com//host/img.jpg` concatenation, not a fix. Prefixes a
 * genuinely relative one (starts with a single `/`) with baseUrl. No
 * baseUrl available (e.g. a preview render with no host context) → returns
 * the relative value as-is: imperfect, but strictly no worse than emitting
 * nothing, and this must never throw or fabricate a host it wasn't given.
 *
 * NON-HTTP(S) SCHEMES (Task #76): any URI carrying a scheme OTHER than
 * http(s) is never a valid Open Graph image — the protocol requires a
 * fetchable http(s) URL a crawler can retrieve, and `data:`, `blob:`,
 * `javascript:`, `mailto:`, `tel:`, `file:`, etc. are all neither. This
 * was originally special-cased to `data:` alone (the concretely observed
 * case — `buildAssetUrlMap` in blob-url-map.ts returns `storageUrl`
 * verbatim with no Blob-vs-base64 distinction, so any not-yet-Blob-migrated
 * asset's raw base64 content can reach this function), but the underlying
 * defect is the whole CLASS of non-http(s) schemes, not just that one: the
 * same silent mangling happens for ANY of them, and the codebase's own
 * `metadata.ogImageUrl` field is validated only as an unstructured
 * `z.record(z.string(), z.unknown())` JSON blob (apps/web's views POST
 * route) with zero per-key format checking, so any scheme can arrive here
 * via direct API write, not just `data:`. Naively falling through to the
 * relative-path branch below for any of them would produce
 * `${baseUrl}data:image/jpeg;base64,...` (or `${baseUrl}javascript:...`,
 * etc.) — syntactically broken and silently non-functional. Returns
 * undefined instead (never mangles it), which the caller already treats as
 * "omit the tag entirely" — strictly better than shipping a tag no crawler
 * will ever render. Leading/trailing whitespace (a plausible copy-paste
 * artifact on a manually-entered URL) is trimmed before every check below,
 * so `" data:..."` is classified correctly instead of silently escaping
 * detection through the relative-path fallback.
 */
export function toAbsoluteOgImage(url: string, baseUrl: string | undefined): string | undefined {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) return trimmed;
  // Any OTHER URI scheme (data:, javascript:, blob:, mailto:, tel:, file:,
  // ...) — RFC 3986 scheme syntax: a letter, then letters/digits/+/-/.,
  // then ':'. A relative path (`/api/cms/assets/{id}`) starts with `/` and
  // never matches this, so it correctly falls through to the branches below.
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return undefined;
  if (!baseUrl) return trimmed;
  return `${baseUrl}${trimmed}`;
}

// ----- Main Render Function -----

/**
 * Render a page from SSG builder output into a complete HTML document.
 *
 * No DB access; its only side effect is the misconfiguration warning below.
 * The consuming app calls buildPageData() first, then renderPage().
 */
export function renderPage(
  pageData: PageData,
  options?: RenderPageOptions,
): RenderedPage {
  let template = getTemplate(pageData.template);
  const usedFallbackTemplate = template === null;
  if (usedFallbackTemplate) {
    // The fallback keeps a misconfigured page rendering instead of 500ing,
    // but it once masked unregistered templates for weeks (hub/spoke,
    // 8ec3c363) — so it must never be silent again. Server-side only.
    console.warn(
      `[@ordinatio/cms] Template "${pageData.template}" is not registered — ` +
        `page "${pageData.route}" is rendering through the DEFAULT template's ` +
        "theme and document wrapper. Add the template to the active theme's templates."
    );
    template = getTemplate('default');
  }
  if (!template) {
    throw cmsError('CMS_300', { templateId: pageData.template });
  }

  // Resolve theme from 3 layers
  const pageThemeOverrides = (pageData.metadata?.theme ?? undefined) as
    | Record<string, unknown>
    | undefined;
  const theme = resolveTheme(
    template.defaultTheme,
    options?.brandVisual,
    pageThemeOverrides as never,
  );

  const resolveAsset = options?.resolveAsset ?? defaultResolveAsset;
  const editMode = options?.editMode === true;
  const sectionIds: string[] = [];
  const sectionHtmlParts: string[] = [];
  // Task #155 (Batch 12): the anchor the NEXT "+ Add section" zone's
  // afterSlotId should carry — null until the first real (id-having) slot
  // is seen, correctly covering both the true top of the page AND right
  // after a global (id-less) nav section, since global sections are always
  // fixed-position and never a real insertion anchor themselves.
  let editAnchorSlotId: string | null = null;
  let emittedLeadingAddZone = false;

  // Render each slot's section
  for (const slot of pageData.slots) {
    const section = getSection(slot.component);
    let slotHtml: string;
    if (!section) {
      // Skip unknown sections with a warning comment in HTML
      slotHtml = `<!-- Section "${inComment(slot.component)}" not found (slot: ${inComment(slot.name)}) -->`;
    } else {
      sectionIds.push(slot.component);

      const ctx: SectionContext = {
        data: slot.data,
        // A slot renders its variation's look ⊕ its own words when live-linked
        // (stage #38); otherwise its flat props, unchanged. See resolveSlotRenderProps.
        props: resolveSlotRenderProps(slot),
        theme,
        slotName: slot.name,
        resolveAsset,
      };

      try {
        slotHtml = section.render(ctx);
      } catch (error) {
        // Render error placeholder instead of crashing the page
        const message = error instanceof Error ? error.message : String(error);
        slotHtml = `<!-- Section "${inComment(slot.component)}" render error: ${inComment(message)} -->`;
      }
    }

    if (editMode) {
      // A leading add-zone right before the FIRST editable slot, anchored
      // at whatever (if anything) editable preceded it — see
      // editAnchorSlotId's own doc comment above.
      if (slot.id && !emittedLeadingAddZone) {
        sectionHtmlParts.push(buildAddSectionZone(editAnchorSlotId, escapeHtml));
        emittedLeadingAddZone = true;
      }
      slotHtml = wrapSlotForEditing(slotHtml, slot.id, slot.component, slot.name, escapeHtml);
    }

    sectionHtmlParts.push(slotHtml);

    if (editMode && slot.id) {
      sectionHtmlParts.push(buildAddSectionZone(slot.id, escapeHtml));
      editAnchorSlotId = slot.id;
    }
  }

  // Assemble section HTML
  const sectionsHtml = sectionHtmlParts.join('\n\n');

  // Build critical CSS (base + used sections only)
  const { css, bytes: criticalCssBytes } = buildCriticalCSS(
    sectionIds,
    theme.cssCustomProperties,
    theme.typeScale,
    theme.fontFaces,
  );

  // Build page metadata. og:image (Task #68): PageMeta.ogImage has existed
  // on the type since this file's original build, but nothing here ever
  // assigned it — every public page rendered with NO og:image tag at all,
  // regardless of what an editor set. Per-page override lives at
  // CmsView.metadata.ogImageUrl / .ogImageAssetId, mirroring the
  // Url-wins-else-resolve-the-AssetId convention every section already uses
  // for its own image props (see e.g. sections/article.ts's imageId/imageSrc).
  // A raw ogImageUrl (external or pre-hosted) always wins over an asset id;
  // an asset id is resolved through the SAME resolveAsset callback sections
  // use, so an og:image can point at a Blob-backed asset (Task #67) exactly
  // like any other page image, with no separate resolution path to drift.
  //
  // MUST be absolute (WorldClass finding): the Open Graph protocol requires
  // og:image to be a fully-qualified URL — crawlers do not resolve relative
  // paths. A raw ogImageUrl is normally already absolute (an editor pastes a
  // full URL), but resolveAsset's real production implementation
  // (cms-public-render.ts) can return a relative fallback path like
  // `/api/cms/assets/{id}` for any asset not yet in the pre-resolved Blob
  // map (the exact, currently-live case per CMS-17: nothing sets
  // isPublic:true yet, so every asset today resolves through that relative
  // fallback) — shipping that straight into og:image would silently produce
  // a tag no real social crawler renders. toAbsoluteOgImage prefixes a
  // relative resolveAsset result with baseUrl; an already-absolute URL
  // (editor-pasted or a Blob CDN URL) passes through untouched.
  const ogImageUrl = pageData.metadata?.ogImageUrl;
  const ogImageAssetId = pageData.metadata?.ogImageAssetId;
  const rawOgImage =
    (typeof ogImageUrl === 'string' && ogImageUrl) ||
    (typeof ogImageAssetId === 'string' && ogImageAssetId ? resolveAsset(ogImageAssetId) : '') ||
    undefined;
  const ogImage = rawOgImage ? toAbsoluteOgImage(rawOgImage, options?.baseUrl) : undefined;

  const meta: PageMeta = {
    route: pageData.route,
    title: pageData.title,
    description: pageData.description,
    publishedAt: pageData.publishedAt,
    builtAt: pageData.builtAt,
    ogImage,
    canonical: options?.baseUrl ? `${options.baseUrl}${pageData.route}` : undefined,
  };

  // Wrap in document
  let html: string;
  try {
    html = template.documentWrapper(sectionsHtml, theme, meta);
  } catch (error) {
    throw cmsError('CMS_306', {
      templateId: template.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  // Inject critical CSS into <head>, plus this page's own custom-CSS escape
  // hatch (2026-09-27 page-level design escape hatch — CmsView.customCss)
  // immediately after it in the SAME replace, so a page-level override
  // naturally wins any equal-specificity collision by source order. Sanitized
  // HERE, at the actual injection point, never at the write boundary alone —
  // see sanitize-page-css.ts's own header for why. undefined (absent/unsafe/
  // empty) renders NO second <style> tag at all — byte-identical to every
  // page built before this field existed.
  const customCss = sanitizePageCustomCss(pageData.customCss);
  // A NON-empty customCss that still came back undefined was genuinely
  // REJECTED (oversized or matched a disallowed CSS pattern) — distinct from
  // the ordinary "off" state (pageData.customCss is null/empty), which needs
  // no warning at all. This must never be silent: the unregistered-template
  // fallback 3 branches up already learned this lesson the hard way (8ec3c363
  // masked a real misconfiguration for weeks) — an admin who wrote real CSS,
  // got a 200 on save (the write route validates type/length only, never
  // content), and sees zero visible change with no error anywhere would hit
  // the identical failure shape for a different field.
  if (typeof pageData.customCss === 'string' && pageData.customCss.trim().length > 0 && customCss === undefined) {
    console.warn(
      `[@ordinatio/cms] CmsView.customCss for page "${pageData.route}" was rejected at render ` +
        'time (oversized, or matched a disallowed CSS pattern) — the page is rendering WITHOUT ' +
        'this override. See sanitize-page-css.ts (DANGEROUS_CSS_RE / PAGE_CUSTOM_CSS_MAX_LENGTH).'
    );
  }
  const customCssBlock = customCss ? `\n<style data-cms-custom-css>${customCss}</style>` : '';
  // FUNCTION-form replacer, NOT a plain string — String.replace()'s STRING
  // replacement argument treats `$&`/`` $` ``/`$'`/`$$`/`$N` as live
  // substitution tokens, even for a literal (non-regex) search string. An
  // admin's customCss containing a completely ordinary `$` sequence (e.g.
  // `content: "Save $";` or, worse, a literal `$'`) would otherwise be
  // silently reinterpreted by replace() itself — independently confirmed
  // exploitable: a `$'` payload duplicated the ENTIRE REMAINDER of the
  // page's HTML into the <style> block, with DANGEROUS_CSS_RE having zero
  // awareness of `$` at all (it's not an HTML/CSS injection vector, it's a
  // bug in how this file calls replace(), one layer BELOW anything a CSS
  // content-sanitizer could ever catch). A function return value is spliced
  // in literally, with no token interpretation — the correct, standard fix
  // for this exact class of bug, not a workaround.
  html = html.replace(
    '<!--CRITICAL_CSS-->',
    () => `<style>${css}</style>${customCssBlock}`,
  );

  // Edit-mode overlay kit (Task #155, Batch 12) — injected before `</body>`
  // with a function-form replace() (no `$` token interpretation); never
  // injected when editMode is false/omitted, so the real public/cached
  // render is byte-identical to before this option existed.
  if (editMode) {
    html = html.replace('</body>', () => `${buildEditorOverlayKit()}\n</body>`);
  }

  return {
    html,
    route: pageData.route,
    criticalCssBytes,
    // Includes the sanitized custom-CSS block (if any) — "total CSS size"
    // must reflect everything actually shipped in the page's <style> tags,
    // not just the section-derived critical CSS.
    totalCssBytes: new TextEncoder().encode(css + (customCss ?? '')).length,
    sectionCount: sectionIds.length,
    renderedAt: new Date().toISOString(),
    usedFallbackTemplate,
  };
}
