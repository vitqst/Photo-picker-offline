import { describe, expect, it } from "vitest";

import { groupCatalog, plannedToolCount } from "./group-catalog";
import { toolCatalog } from "./tool-catalog";
import { getToolByPath, toolRegistry } from "./tool-registry";

describe("tool registry", () => {
  const advertisedIds = [
    "case-convert",
    "slugify",
    "diff",
    "word-count",
    "line-tools",
    "regex",
    "lorem",
    "unicode",
    "json",
    "base64",
    "data-convert",
    "jwt",
    "sql",
    "cron",
    "curl",
    "json-types",
    "timestamp",
    "lunar",
    "timezone",
    "date-diff",
    "duration",
    "working-days",
    "ids",
    "password",
    "qr",
    "barcode",
    "mock",
    "meta",
    "favicon",
    "pdf",
    "pdf-image",
    "ebook-reader",
    "sheets",
    "zip",
    "checksum",
    "hash",
    "strength",
    "hibp",
    "certificate",
    "hmac",
    "photo-cure",
    "photo-collage",
  ];

  it("uses the tool catalog as metadata source for all 42 advertised tools", () => {
    expect(toolCatalog.map((tool) => tool.id)).toEqual(advertisedIds);
    expect(plannedToolCount).toBe(42);
    expect(groupCatalog.flatMap((group) => group.tools.map((tool) => tool.id))).toEqual(
      advertisedIds,
    );
    expect(
      groupCatalog.flatMap((group) =>
        group.tools.map((tool) => toolCatalog.find((entry) => entry.id === tool.id)),
      ),
    ).not.toContain(undefined);
  });

  it("exposes Photo Cure as a private lazy-loaded media tool", () => {
    const photoCure = toolRegistry.find((tool) => tool.id === "photo-cure");

    expect(photoCure).toMatchObject({
      id: "photo-cure",
      group: "media",
      path: "/tools/photo-cure",
      privacy: "local-only",
      status: "ready",
      name: {
        en: "Photo Cure",
        vi: "Lọc ảnh",
      },
    });
    expect(photoCure?.keywords.en).toEqual(
      expect.arrayContaining(["photo", "cull", "burst"]),
    );
    expect(photoCure?.load).toEqual(expect.any(Function));
    expect(getToolByPath("/tools/photo-cure/")).toBe(photoCure);
  });

  it("exposes both implemented Media tools as lazy routes", () => {
    const readyMediaTools = toolRegistry.filter(
      (tool) => tool.group === "media",
    );

    expect(readyMediaTools.map((tool) => tool.id)).toEqual([
      "photo-cure",
      "photo-collage",
    ]);
    readyMediaTools.forEach((tool) => {
      expect(tool).toMatchObject({
        status: "ready",
        group: "media",
        privacy: "local-only",
      });
      expect(tool.load).toEqual(expect.any(Function));
      expect(getToolByPath(tool.path)).toBe(tool);
    });
  });

  it("exposes implemented text tools as lazy routes", () => {
    const readyTextIds = [
      "case-convert",
      "slugify",
      "diff",
      "word-count",
      "line-tools",
      "regex",
      "lorem",
      "unicode",
    ];
    const readyTextTools = toolRegistry.filter((tool) => tool.group === "text");

    expect(readyTextTools.map((tool) => tool.id)).toEqual(readyTextIds);
    readyTextTools.forEach((tool) => {
      expect(tool).toMatchObject({ status: "ready", group: "text" });
      expect(tool.load).toEqual(expect.any(Function));
      expect(getToolByPath(tool.path)).toBe(tool);
    });
  });

  it("exposes implemented Developer & Data tools as lazy routes", () => {
    const readyDeveloperIds = [
      "json",
      "base64",
      "data-convert",
      "jwt",
      "sql",
      "cron",
      "curl",
      "json-types",
    ];
    const readyDeveloperTools = toolRegistry.filter(
      (tool) => tool.group === "developer",
    );

    expect(readyDeveloperTools.map((tool) => tool.id)).toEqual(
      readyDeveloperIds,
    );
    readyDeveloperTools.forEach((tool) => {
      expect(tool).toMatchObject({ status: "ready", group: "developer" });
      expect(tool.load).toEqual(expect.any(Function));
      expect(getToolByPath(tool.path)).toBe(tool);
    });
  });

  it("exposes implemented Date & Time tools as lazy routes", () => {
    const readyDateIds = [
      "timestamp",
      "lunar",
      "timezone",
      "date-diff",
      "duration",
      "working-days",
    ];
    const readyDateTools = toolRegistry.filter(
      (tool) => tool.group === "date-time",
    );

    expect(readyDateTools.map((tool) => tool.id)).toEqual(readyDateIds);
    readyDateTools.forEach((tool) => {
      expect(tool).toMatchObject({ status: "ready", group: "date-time" });
      expect(tool.load).toEqual(expect.any(Function));
      expect(getToolByPath(tool.path)).toBe(tool);
    });
  });

  it("exposes implemented Generator tools as lazy routes", () => {
    const readyGeneratorIds = [
      "ids",
      "password",
      "qr",
      "barcode",
      "mock",
      "meta",
      "favicon",
    ];
    const readyGeneratorTools = toolRegistry.filter(
      (tool) => tool.group === "generators",
    );

    expect(readyGeneratorTools.map((tool) => tool.id)).toEqual(
      readyGeneratorIds,
    );
    readyGeneratorTools.forEach((tool) => {
      expect(tool).toMatchObject({ status: "ready", group: "generators" });
      expect(tool.load).toEqual(expect.any(Function));
      expect(getToolByPath(tool.path)).toBe(tool);
    });
  });

  it("exposes implemented Files & Documents tools as lazy routes", () => {
    const readyFileIds = ["pdf", "pdf-image", "ebook-reader", "sheets", "zip", "checksum"];
    const readyFileTools = toolRegistry.filter((tool) => tool.group === "files");

    expect(readyFileTools.map((tool) => tool.id)).toEqual(readyFileIds);
    readyFileTools.forEach((tool) => {
      expect(tool).toMatchObject({ status: "ready", group: "files" });
      expect(tool.load).toEqual(expect.any(Function));
      expect(getToolByPath(tool.path)).toBe(tool);
    });
  });

  it("exposes implemented Security tools as lazy routes", () => {
    const readySecurityIds = [
      "hash",
      "strength",
      "hibp",
      "certificate",
      "hmac",
    ];
    const readySecurityTools = toolRegistry.filter(
      (tool) => tool.group === "security",
    );

    expect(readySecurityTools.map((tool) => tool.id)).toEqual(readySecurityIds);
    readySecurityTools.forEach((tool) => {
      expect(tool).toMatchObject({ status: "ready", group: "security" });
      expect(tool.load).toEqual(expect.any(Function));
      expect(getToolByPath(tool.path)).toBe(tool);
    });
    expect(readySecurityTools.find((tool) => tool.id === "hibp")?.privacy).toBe(
      "network-prefix",
    );
  });

  it("keeps registry ids and paths unique", () => {
    expect(new Set(toolCatalog.map((tool) => tool.id))).toHaveProperty(
      "size",
      toolCatalog.length,
    );
    expect(new Set(toolCatalog.map((tool) => tool.path))).toHaveProperty(
      "size",
      toolCatalog.length,
    );
    expect(new Set(toolRegistry.map((tool) => tool.id))).toHaveProperty(
      "size",
      toolRegistry.length,
    );
    expect(new Set(toolRegistry.map((tool) => tool.path))).toHaveProperty(
      "size",
      toolRegistry.length,
    );
  });
});
