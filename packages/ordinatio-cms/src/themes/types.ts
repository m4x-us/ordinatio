// The contract between the engine and a theme. The engine owns rendering,
// the section catalog and theme resolution; a theme owns every value that
// identifies one particular site: its colours, its page structures, and the
// hosts its sections talk to.

import type { TemplateDefinition, ThemeConfig } from '../templates/types';

/**
 * Literal values baked into section stylesheets as `var(--x, <literal>)`
 * fallbacks. They are literals rather than custom properties because a page
 * that defines no override must still paint with the theme's own colour.
 */
export interface ThemePalette {
  /** The brand colour used for highlighted fills, active states and link hovers. */
  readonly brand: string;
}

/** A stylesheet whose text depends on the active theme's palette. */
export type ThemedCss = (palette: ThemePalette) => string;

/** Hosts a theme's sections are allowed to load scripts from or call. */
export interface ThemeIntegrations {
  /**
   * Origin serving the booking widget script and API. Fixed per theme, never
   * a per-page value: a page-editable host would let page content choose
   * which origin's script runs on the site. Omit it and sections that embed
   * the widget render without it.
   */
  bookingWidgetBaseUrl?: string;
}

export interface CmsTheme {
  /** Stable identifier, reported by diagnostics. */
  id: string;
  /** Human-readable name. */
  name: string;
  /** Replace the object to change it; stylesheets are cached per palette object. */
  readonly palette: ThemePalette;
  /**
   * Theme used when a section renders outside any page template, such as a
   * single-section preview in an editor.
   */
  baseTheme: ThemeConfig;
  /**
   * Every page template this theme offers, in gallery order. Must include
   * one with id `default`: pages naming an unknown template render through it.
   */
  templates: TemplateDefinition[];
  integrations: ThemeIntegrations;
  /** Starter content per registered section id, for a section added to a page. */
  sectionDefaults: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

// no-test-ok — types only.
