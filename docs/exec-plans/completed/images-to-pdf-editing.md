# Images to PDF preparation

## Intent and design

Add local image previews, independent clockwise quarter-turn rotation, and optional
compression before PDF creation. Keep existing PDF-to-PNG behavior, lazy loading,
input limits, cancellation, and browser-only processing. Ship English/Vietnamese
controls together.

Use the existing workspace and worker. Compression presets: off (default), balanced
(JPEG quality 0.8, maximum edge 2400), smaller (JPEG quality 0.6, maximum edge 1600).
JPEG compression fills transparency with white; explain this next to the control.
Preserve original page dimensions when downsampling; apply rotation in PDF geometry
so uncompressed files do not need rasterization. Previews show source images with
selected rotation. Avoid dependencies and shell changes.

Alternatives: always recompress would lose quality unnecessarily; a quality slider
would provide more control but need more explanation. Presets are the initial default.

## Tasks

- [x] Add failing tests for preview/rotation/settings, cleanup, PDF geometry, compression.
- [x] Implement worker image preparation and PDF generation, then UI controls.
- [x] Update product spec and verify with npm run check.
- [x] Review diff and move plan to completed.

## Verification and review

- Image-to-PDF tests: 22 passing (including independently rotated previews,
  worker settings, cancellation, URL cleanup, actual PDF generation, compression,
  and seven EXIF camera orientation/mirroring cases).
- `npm run typecheck`: passes.
- `npm run build`: passes.
- `git diff --check`: passes.
- Browser: selected PNG, rotated preview, selected Balanced, converted through the
  actual worker, and downloaded a valid PDF. Sample 3000×1500 PNG was 87,302 bytes;
  balanced JPEG was 18,103 bytes at 2400×1200; PDF was 19,092 bytes.
- Full `npm run check` stops at existing unrelated failures: `src/app/App.test.tsx`
  cannot access localStorage under Node 26; `src/tools/timezone/timezone.test.ts`
  expects GMT but receives GMT+0. The default test discovery also duplicates these
  failures inside `.worktrees/mobile-photo-collage/`. Full suite: 709 passed,
  48 failed before the additional orientation cases. No unrelated files changed.
- Independent review found JPEG EXIF orientation mismatch with browser previews.
  Corrected by applying EXIF rotation/mirroring in PDF geometry without re-encoding
  original JPEG bytes. Added a local oriented JPEG fixture and regression tests.

The user confirmed Off / Balanced / Smaller file presets.

Follow-up independent review: no substantive findings after the EXIF fix.

## Production release — 2026-11-04

Released to Firebase project `comfort-24173`, hosting site `vitool`:
https://vitool.web.app/tools/pdf-image

Built from HEAD plus only the image-to-PDF tool upgrade in an isolated temporary
snapshot, excluding unrelated workspace edits. Node 22 verification: 370 tests
passed; one unchanged timezone formatting assertion still failed (GMT vs GMT+0).
Type checking and production build passed. Firebase confirmed release complete.
Verified deployed HTML and image-tool JavaScript hashes match the release build.
Production browser smoke test selected a PNG, previewed it, rotated 90°, enabled
Balanced compression, converted via the worker, and downloaded `images.pdf`
(3,765 bytes with a valid PDF-1.7 header).
