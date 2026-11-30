# Offline ebook reader

Open `/tools/ebook-reader` to read EPUBs and manage a private library. With the service worker active, the reader can reload and open new local EPUBs offline. Books never leave the device. The library stores files in OPFS where supported, with an IndexedDB fallback. It stores progress, settings, annotations, and reading time locally. A saved book uses its SHA-256 identifier in the URL fragment.

Choose one or more EPUBs, drop them onto the library, or open an EPUB with the installed app on supported desktop browsers. Android Chromium can share EPUBs to the installed app. Temporary reading keeps book data in memory. The library has grid and list layouts, title and author search, sorting, usage estimates, and local ZIP backup and restore.

EPUB reading supports pagination and scrolling, exact CFI resume, a table of contents, book search, keyboard/touch navigation, four themes plus a system default, local Literata and Be Vietnam Pro fonts, typography controls, optional screen wake lock, and immersive mode. Readers can create bookmarks and highlights, edit notes, and export Markdown annotations. Read-aloud uses available on-device voices and prefers Vietnamese for Vietnamese books. The reader shows reading time by day and estimates time left in the chapter. Use the copy action for a selected word or passage.

DRM-protected EPUBs show an error. HTML and SVG are sanitized before opening in a sandboxed frame. Chapter CSP blocks scripts and network resources. Opening a remote link requires confirmation.

PDF, TXT, MOBI/AZW3, FB2 and CBZ are planned separately. See [the reader README](../../src/tools/ebook-reader/README.md) for local verification.
