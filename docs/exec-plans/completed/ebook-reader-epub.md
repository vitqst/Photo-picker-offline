# Complete the EPUB reader first

- [x] Extend the EPUB reader with settings, Vietnamese fonts, continuous scroll, search, wake lock and immersive mode.
- [x] Add EPUB bookmarks, four highlight colors, editable notes and Markdown export.
- [x] Add offline ZIP backup and restore, EPUB file handling and Android share entry.
- [x] Add local-voice read-aloud, selected-text copy and reading time.
- [x] Verify the production build, offline browser workflows, accessibility, bundle size and performance.

PDF, TXT and the additional file formats remain in the original ebook reader plan.

The EPUB branch passed 447 unit tests and 25 Chromium/WebKit browser tests. WebKit skips the Chromium-specific Android share scenario. Axe found zero serious or critical issues in the library and reader.

Mobile Lighthouse scored 96 for performance and 100 for accessibility. The main JavaScript bundle grew by 380 bytes. A 5 MiB synthetic EPUB opened offline in 969–1382 ms across three runs with mobile viewport emulation and 4× CPU slowdown. That timing is a lab measurement. PWA installation and offline behavior were checked separately from the current Lighthouse categories. Native Android share and audible on-device speech need device verification.
