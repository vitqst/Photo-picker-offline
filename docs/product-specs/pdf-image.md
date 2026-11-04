# PDF ↔ image

## Purpose

Render local PDF pages to PNG files or combine local PNG/JPEG images into a PDF.

## Inputs and limits

- PDF → PNG: one PDF up to 100 MB, a page expression, and 1×, 1.5×, or 2×
  render scale. At most 50 pages may be rendered per operation.
- Image → PDF: 1–50 PNG/JPEG images totaling no more than 100 MB, using either
  original image page dimensions or A4 contain layout.

Malformed, encrypted, unsupported, empty, and over-limit inputs are rejected.

## Output and lifecycle

A single selected PDF page produces `page-N.png`; multiple pages produce
`pdf-pages.zip`. Images produce `images.pdf`. PDF.js rendering uses its parsing
worker plus OffscreenCanvas inside a short-lived tool worker. Image embedding
uses PDF-lib in the same worker. Page rendering tasks and the worker can be
cancelled. All output URLs are revoked on replacement, reset, and unmount.

## Privacy and accessibility

Files remain in the browser; no network or persistent storage is used. Bilingual
semantic controls expose direction, files, range, scale/layout, convert, cancel,
reset, progress, errors, and download.

## Image preparation

Selected images have numbered local previews and independent clockwise 90° rotation
controls. Preview rotation matches the exported PDF. JPEG camera orientation and mirroring
are honored even when compression is off, without recompressing original bytes. Replacing files resets rotations;
reset, replacement, mode changes, and unmount revoke preview URLs. Invalid selections
are rejected before previews are created.

Before conversion, choose compression for the batch:

- Off (default): embed original PNG/JPEG data without resampling.
- Balanced: JPEG quality 0.8 with a maximum edge of 2400 pixels.
- Smaller file: JPEG quality 0.6 with a maximum edge of 1600 pixels.

Compression never enlarges pixel dimensions. Transparent pixels become white in
JPEG, and savings depend on the image. Compression is limited to 50 megapixels per
image. Compression and PDF generation run in the tool worker. Downsampling preserves
the original PDF page dimensions; quarter-turn rotation swaps visible original page
dimensions while A4 follows the selected portrait or landscape orientation. Previews show source images and selected
rotation, not the JPEG compression artifacts. Editing rotation, layout, or compression
invalidates a previous PDF output. Preparation controls are disabled while converting;
cancel terminates the worker immediately, including during compression or saving.

## Page preview and ordering

A4 layout exposes Portrait (default) and Landscape page orientation independently
of each image's rotation. Previews show the page shape, contain placement, and
36-point margins used by export. Original-size previews use the rotated image's
page dimensions. Preview geometry and exported PDF geometry share one calculation.

Numbered pages can be moved up/down using keyboard-accessible buttons. Export uses
the displayed order; image rotation and preview URLs stay attached to the source
image. Boundary buttons and all preparation controls during conversion are disabled.
Changing orientation or order invalidates an earlier PDF download. Replacing files
resets order and rotations; Reset also restores Portrait. English and Vietnamese
labels and page-move announcements are supplied together.
