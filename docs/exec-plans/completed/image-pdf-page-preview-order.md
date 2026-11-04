# PDF page preview, orientation, and order

Add A4 portrait/landscape selection independent of image rotation. Previews show
page shape, margins, image placement and numbering matching export. Original-size
pages continue to follow rotated source dimensions. Keep browser-only processing,
compression, EXIF handling, cancellation, bilingual copy, and keyboard access.

Use shared page geometry for preview and worker export. Preserve source files,
URLs and rotations while reordering through a separate index order. Provide native
Move up/down buttons with boundary and processing disabled states. Changing page
orientation or order invalidates existing output. Keep PDF-to-PNG unchanged.

- [x] Write failing geometry, preview/orientation, and ordered-export tests.
- [x] Implement shared geometry, worker orientation and preview/order controls.
- [x] Verify tool tests, typecheck, build and browser behavior; review.
- [x] Release only PDF-image changes to the configured Firebase site and smoke-test.

## Verification

- 25 tool tests pass, including preview orientation, ordered worker requests with
  preserved rotations, shared geometry, and visible A4 export dimensions at all
  four image rotations in both portrait and landscape.
- Isolated release snapshot: 373 suite tests pass; one unchanged timezone test
  fails (UTC offset GMT+0 vs expected GMT). No unrelated workspace edits included.
- TypeScript and production build pass under Node 22; git diff --check passes.
- Browser: selected two PNGs, chose landscape, rotated the first image, moved it
  down, enabled Balanced compression and downloaded a valid PDF. Portrait switch
  clears the outdated download. At 390px viewport, page previews fit without
  horizontal document overflow.
- Independent review found no substantive issues in geometry, ordering or cleanup.

## Release

Deployed to https://vitool.web.app/tools/pdf-image on 2026-11-04. Firebase reported
release complete. Deployed HTML and PDF-image bundle hashes match the release
snapshot. Production smoke test verified landscape previews, moving first.png
after second.png, and downloading a valid 1,644-byte images.pdf. Refresh loads
the new application bundle when a browser retains the previous navigation.
