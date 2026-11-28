# Changelog

All notable changes to `@ordinatio/cms`. The format follows [Keep a Changelog](https://keepachangelog.com/), and the package follows [Semantic Versioning](./README.md#versioning-and-compatibility).

## [1.0.2] - 2026-11-28

### Changed

- All style names and CSS variables now start with `ocms-` instead of the first site's prefix. Pages and variations saved under the previous prefix must be moved to the new one: replace the old prefix with `ocms-` in saved custom CSS, section props and section content. The package has no known users outside its author.
- The render-time rewrite of the previous prefix is gone, so anything still stored under the previous prefix renders unstyled until it is moved.

- The brand-specific theme, business contact details and the first site's name are no longer in the package: the bundled default is the neutral theme, and a host supplies its own branded theme.
- Importing the package root now activates the neutral theme. Hosts that relied on the previously bundled brand theme must activate their own with `activateTheme()`.

## [1.0.1] - 2026-11-25

### Changed

- Renamed the feature section family: its section ids, style names, CSS variables and the frosted-panel theme option now use the words "feature" and "frosted". Nothing else changed. Version 1.0.0 was withdrawn from npm two days after release and npm does not reuse a version number, so this rename ships as a patch. Anything saved under the 1.0.0 names must be moved to the new names; the package has no known users of 1.0.0 outside its author.

### Fixed

- The README Quick Start described the old content engine and did not work with this package. It now holds the working example from `AGENTS.md`.

## [1.0.0] - 2026-11-23

The first release.

### Added

- **Engine.** Pages made of sections, drawn as HTML by a theme; content artifacts with versions, verification states and dependency tracking; section variations (a shared look that pages follow, with confirmation before a change reaches every page); saved page templates; sitewide navigation and footer.
- **Editing API.** Web `Request` → `Response` handlers for pages, sections, content, assets, previews, page assembly by name, templates, variations and sitewide sections, mounted with `createCmsApi({ authorize })`. The package has no login: the host decides who may edit.
- **Public API.** `createCmsPublicApi` serves the machine-readable site description and an RSS/JSON feed with no sign-in, for a site the host names.
- **Storage.** Postgres (your own Prisma client, tables created by `npx ordinatio-cms setup-sql`) or plain files, with the same row format, so content can move between them.
- **Themes.** A theme supplies palette, page templates and starter content. A neutral theme is bundled and active by default; a second example theme is exported.
- **Editor pieces.** The click-to-edit overlay and the generic section form (`@ordinatio/cms/editor`).
- **For AI readers.** `describeCms()` reports what is installed and wired and what is wrong; `AGENTS.md` is a guide with an example that is run as a test.
- **Errors.** Every failure carries a code and a reference; the codes are listed in the README.

### Security

- Links, author HTML, uploads, page CSS, theme values and slot names are checked before they reach a page; the preview carries a content security policy; unreadable request bodies answer 400; the public endpoints were fuzzed with no server error. The threat model is in the README.

### Known limits

- ES modules only: there is no `require` entry. Use `import`, or `await import()` from CommonJS.
- The `ocms-` prefix on style class names is kept in 1.0.0 because saved page CSS depends on it.
- The dashboard screens of a host site are not part of the package.
