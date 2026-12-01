# Offline EPUB reader

Open `/tools/ebook-reader` and choose or drop EPUBs. Select **Read without saving** for a temporary session. With an active service worker, you can reload the reader and open new local books offline. Installed-app file and share targets depend on browser and OS support.

The reader saves EPUB CFI positions, settings, bookmarks, highlights, notes and reading time on this device. Use the library's backup controls to export or restore books and annotations as a ZIP. A book's annotations can also be downloaded as Markdown. Read-aloud needs an installed local voice. The reader uses that voice with no speech service calls.

Run `npm run check` for unit tests, type checking and a production build. Run `npm run test:e2e` to verify Chromium and WebKit against that build. GitHub Actions runs the same browser tests. The Vietnamese fixture uses public-domain excerpts from Nguyễn Du’s *Truyện Kiều*. The DRM fixture declares encryption for testing.

[Screenshots for initial EPUB support](../../../docs/screenshots/ebook-reader/m1) · [Full EPUB reader screenshots](../../../docs/screenshots/ebook-reader/epub)
