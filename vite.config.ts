import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { configDefaults, defineConfig } from "vitest/config";

import firebase from "./firebase.json";

import { groupCatalog } from "./src/registry/group-catalog";
import { toolCatalog } from "./src/registry/tool-catalog";

function registryArtifacts() {
  return {
    name: "registry-artifacts",
    apply: "build" as const,
    async closeBundle() {
      const baseUrl = (process.env.VIT_SITE_URL ?? "https://vit.tools").replace(/\/+$/, "");
      const groupPaths = groupCatalog.map((group) => `/groups/${group.id}`);
      const urls = ["/", ...groupPaths, ...toolCatalog.map((tool) => tool.path)];
      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...urls.map((path) => `  <url><loc>${baseUrl}${path}</loc></url>`),
        "</urlset>",
        "",
      ].join("\n");

      await mkdir("dist", { recursive: true });
      await writeFile("dist/sitemap.xml", xml, "utf8");

      const appShell = await readFile("dist/index.html", "utf8");
      await Promise.all(
        toolCatalog.map(async (tool) => {
          const routeDirectory = `dist${tool.path}`;
          const title = `${tool.name.en} — private browser tool | vit.tools`;
          const staticPage = appShell
            .replace(
              /<title>.*?<\/title>/,
              `<title>${escapeHtml(title)}</title>`,
            )
            .replace(
              /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
              `<meta name="description" content="${escapeHtml(tool.description.en)}" />`,
            )
            .replace(
              "</head>",
              `    <link rel="canonical" href="${baseUrl}${tool.path}" />\n  </head>`,
            );

          await mkdir(routeDirectory, { recursive: true });
          await writeFile(`${routeDirectory}/index.html`, staticPage, "utf8");
        }),
      );

      await Promise.all(
        groupCatalog.map(async (group) => {
          const path = `/groups/${group.id}`;
          const routeDirectory = `dist${path}`;
          const title = `${group.name.en} tools — private browser tools | vit.tools`;
          const description = `${group.tools.length} ${group.name.en.toLocaleLowerCase()} utilities that run in your browser.`;
          const staticPage = appShell
            .replace(
              /<title>.*?<\/title>/,
              `<title>${escapeHtml(title)}</title>`,
            )
            .replace(
              /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/,
              `<meta name="description" content="${escapeHtml(description)}" />`,
            )
            .replace(
              "</head>",
              `    <link rel="canonical" href="${baseUrl}${path}" />\n  </head>`,
            );

          await mkdir(routeDirectory, { recursive: true });
          await writeFile(`${routeDirectory}/index.html`, staticPage, "utf8");
        }),
      );
      type Chunk = { file: string; imports?: string[]; dynamicImports?: string[]; css?: string[]; assets?: string[] };
      const manifest: Record<string, Chunk> = JSON.parse(await readFile("dist/.vite/manifest.json", "utf8"));
      const precache = new Set(["/", "/tools/ebook-reader", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"]);
      const visited = new Set<string>();
      const addChunk = (key: string, dynamic: boolean) => {
        const chunk = manifest[key];
        if (!chunk || visited.has(key)) return;
        visited.add(key);
        for (const file of [chunk.file, ...chunk.css ?? [], ...chunk.assets ?? []]) precache.add(`/${file}`);
        for (const dependency of chunk.imports ?? []) addChunk(dependency, dynamic);
        if (dynamic) for (const dependency of chunk.dynamicImports ?? []) addChunk(dependency, true);
      };
      addChunk("index.html", false);
      addChunk("src/tools/ebook-reader/index.ts", true);
      for (const asset of await readdir("dist/assets")) {
        if (/^(?:ingest|backup)\.worker-|\.woff2?$/.test(asset)) precache.add(`/assets/${asset}`);
      }
      const shareHandler = await readFile("src/tools/ebook-reader/file-entry-sw.js", "utf8");
      const worker = (await readFile("public/sw.js", "utf8"))
        .replace("// __EBOOK_SHARE_HANDLER__", () => shareHandler);
      const hash = createHash("sha256").update(worker).update(JSON.stringify([...precache]));
      for (const asset of ["manifest.webmanifest", "icon-192.png", "icon-512.png"]) {
        hash.update(await readFile(`public/${asset}`));
      }
      const revision = hash.digest("hex").slice(0, 16);
      await writeFile("dist/sw.js", worker
        .replace("vit-tools-development", `vit-tools-${revision}`)
        .replace('["/manifest.webmanifest"]', JSON.stringify([...precache])), "utf8");

    },
  };
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export default defineConfig({
  plugins: [react(), tailwindcss(), registryArtifacts()],
  build: { manifest: true },
  preview: {
    headers: Object.fromEntries(firebase.hosting.headers[0].headers.map(({ key, value }) => [key, value])),
  },
  test: {
    environment: "jsdom",
    exclude: [...configDefaults.exclude, "e2e/**"],
    globals: true,
    restoreMocks: true,
    setupFiles: ["./src/test/setup.ts"],
  },
});
