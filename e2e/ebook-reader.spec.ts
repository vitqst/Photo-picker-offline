import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const route = "/tools/ebook-reader";
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("vit.locale", '"en"'));
});

const fixture = "fixtures/ebook-reader/truyen-kieu.epub";

test("resumes three page turns later and opens a new EPUB offline", async ({ page, context }) => {
  await page.goto(route);
  await expect(page.getByRole("button", { name: "Open book" })).toBeEnabled();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true }));
    }
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("input[type=file][multiple]")).toBeEnabled();
  await page.locator("input[type=file][multiple]").setInputFiles(fixture);
  const chapter = page.frameLocator("iframe[title='Book chapter']");
  await expect(chapter.getByText("Trăm năm", { exact: false })).toBeVisible();
  for (const text of ["Trải qua", "Lạ gì", "Cảo thơm"]) {
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(chapter.getByText(text, { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Next page" })).toBeEnabled();
  }
  await expect(page.getByRole("slider", { name: "Reading progress" })).not.toHaveValue("0");
  await page.reload();
  await expect(chapter.getByText("Cảo thơm", { exact: false })).toBeVisible();
});

test("rejects DRM and keeps a temporary reading session out of the library", async ({ page }) => {
  await page.goto(route);
  await expect(page.locator("input[type=file][multiple]")).toBeEnabled();
  await page.locator("input[type=file][multiple]").setInputFiles("fixtures/ebook-reader/fake-drm.epub");
  await expect(page.getByRole("alert")).toContainText("DRM-protected");
  await page.getByRole("checkbox", { name: "Read without saving" }).check();
  await expect(page.locator("input[type=file][multiple]")).toBeEnabled();
  await page.locator("input[type=file][multiple]").setInputFiles(fixture);
  await expect(page.getByRole("button", { name: "Next page" })).toBeVisible();
  await page.getByRole("button", { name: "Back to library" }).click();
  await expect(page.getByText("Your library is empty.")).toBeVisible();
});

test("has no serious axe violations in library or reader", async ({ page }) => {
  await page.goto(route);
  const scan = async () => {
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))).toEqual([]);
  };
  await scan();
  await expect(page.locator("input[type=file][multiple]")).toBeEnabled();
  await page.locator("input[type=file][multiple]").setInputFiles(fixture);
  await expect(page.frameLocator("iframe[title='Book chapter']").getByText("Trăm năm", { exact: false })).toBeVisible();
  await scan();
});

test("ships offline install icons in the shared PWA manifest", async ({ page, context }) => {
  await page.goto(route);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  const manifest = await page.evaluate(async () => (await fetch("/manifest.webmanifest")).json());
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(["192x192", "512x512"]);
  for (const icon of manifest.icons) {
    expect(await page.evaluate(async (path) => (await fetch(path)).ok, icon.src)).toBe(true);
  }
});

test("blocks untrusted chapter requests and scripts", async ({ page, context }) => {
  const attempts: string[] = [];
  context.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/ebook-untrusted-")) attempts.push(request.url());
  });
  await page.goto(route);
  const input = page.locator("input[type=file][multiple]");
  await expect(input).toBeEnabled();
  await input.setInputFiles("fixtures/ebook-reader/untrusted-content.epub");
  const chapter = page.frameLocator("iframe[title='Book chapter']");
  await expect(chapter.getByText("Trăm năm", { exact: false })).toBeVisible();
  await chapter.getByText("Test", { exact: true }).click();
  await expect(page.locator("body")).not.toHaveAttribute("data-ebook-script");
  expect(attempts).toEqual([]);
});
