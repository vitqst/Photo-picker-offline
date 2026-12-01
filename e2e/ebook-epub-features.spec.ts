import { expect, test, type Page } from "@playwright/test";

const route = "/tools/ebook-reader";
const fixture = "fixtures/ebook-reader/truyen-kieu.epub";

async function read(page: Page) {
  await page.addInitScript(() => localStorage.setItem("vit.locale", '"en"'));
  await page.goto(route);
  const input = page.locator("input[type=file][multiple]");
  await expect(input).toBeEnabled();
  await input.setInputFiles(fixture);
  const chapter = page.frameLocator("iframe[title='Book chapter']");
  await expect(chapter.getByText("Trăm năm", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next page" })).toBeEnabled();
  return chapter;
}

test("changes theme and flow, searches the book, and restores settings", async ({ page }) => {
  const chapter = await read(page);
  await page.getByRole("button", { name: "Reading settings" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Theme" }).selectOption("dark");
  await dialog.getByRole("combobox", { name: "Reading layout" }).selectOption("scrolled");
  await page.keyboard.press("Escape");
  await expect(page.locator("foliate-paginator")).toHaveAttribute("flow", "scrolled");
  await page.getByRole("button", { name: "Search book" }).click();
  await page.getByRole("searchbox", { name: "Search book" }).fill("Cảo thơm".normalize("NFD"));
  await page.getByRole("searchbox", { name: "Search book" }).press("Enter");
  await page.getByRole("button", { name: /Cảo thơm lần giở/ }).click();
  await expect(chapter.getByText("Cảo thơm", { exact: false })).toBeVisible();
  await page.reload();
  await expect(page.locator("foliate-paginator")).toHaveAttribute("flow", "scrolled");
  await expect(chapter.getByText("Cảo thơm", { exact: false })).toBeVisible();
});

test("enters and exits immersive mode by keyboard", async ({ page }) => {
  await read(page);
  await page.getByRole("button", { name: "Immersive mode" }).click();
  await expect(page.locator(".ebook-immersive")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ebook-immersive")).toHaveCount(0);
});

test("keeps a colored highlight and bookmark note after reloading", async ({ page }) => {
  const chapter = await read(page);
  await chapter.getByText("Trăm năm", { exact: false }).evaluate((paragraph) => {
    const range = paragraph.ownerDocument.createRange();
    range.selectNodeContents(paragraph);
    const selection = paragraph.ownerDocument.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await expect(page.getByRole("button", { name: "Copy selected text" })).toBeVisible();
  await page.getByRole("button", { name: "Annotations" }).click();
  await page.getByRole("button", { name: "Highlight in green" }).click();
  await expect(page.getByText("Highlight (Green)")).toBeVisible();
  await page.getByRole("button", { name: "Bookmark position" }).click();
  await page.getByRole("textbox", { name: "Note Bookmark" }).fill("Return here");
  await page.getByRole("listitem", { name: "Bookmark" }).getByRole("button", { name: "Save note" }).click();
  await expect.poll(() => page.evaluate(() => new Promise<string | undefined>((resolve, reject) => {
    const open = indexedDB.open("ebook-reader");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const annotations = db.transaction("annotations", "readonly").objectStore("annotations").getAll();
      db.close();
      annotations.onerror = () => reject(annotations.error);
      annotations.onsuccess = () => resolve(annotations.result.find((item) => item.type === "bookmark")?.note);
    };
  }))).toBe("Return here");
  await page.reload();
  await expect(chapter.getByText("Trăm năm", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Annotations" }).click();
  await expect(page.getByText("Highlight (Green)")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Note Bookmark" })).toHaveValue("Return here");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Markdown" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.md$/);
});

test("exports and restores a library backup while offline", async ({ page, context }, info) => {
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
  await read(page);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.getByRole("button", { name: "Back to library" }).click();
  await expect(page.getByRole("button", { name: "Export backup" })).toBeEnabled();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup" }).click();
  const path = info.outputPath("reader-backup.zip");
  await (await download).saveAs(path);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete Truyện Kiều" }).click();
  await expect(page.getByText("Your library is empty.")).toBeVisible();
  await page.locator('input[aria-label="Backup ZIP"]').setInputFiles(path);
  await expect(page.getByText("1 imported, 0 already in your library.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Truyện Kiều Nguyễn Du/ })).toBeVisible();
});

test("passes an installed-app file launch to the local library", async ({ page }) => {
  const { readFile } = await import("node:fs/promises");
  const bytes = Array.from(await readFile(fixture));
  await page.addInitScript(() => {
    localStorage.setItem("vit.locale", '"en"');
    Object.defineProperty(window, "launchQueue", {
      configurable: true,
      value: {
        setConsumer: (consumer: (params: { files: { getFile: () => Promise<File> }[] }) => void) => {
          Object.assign(window, { launchExample: (data: number[]) => {
            consumer({ files: [{ getFile: async () => new File([Uint8Array.from(data)], "opened.epub") }] });
          } });
        },
      },
    });
  });
  await page.goto(route);
  await page.waitForFunction(() => typeof Reflect.get(window, "launchExample") === "function");
  await page.evaluate((data) => Reflect.get(window, "launchExample")(data), bytes);
  await expect(page.frameLocator("iframe[title='Book chapter']").getByText("Trăm năm", { exact: false })).toBeVisible();
});

test("processes a shared EPUB offline through the service worker", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Android web share target is a Chromium feature");
  const { readFile } = await import("node:fs/promises");
  const bytes = Array.from(await readFile(fixture));
  await page.addInitScript(() => localStorage.setItem("vit.locale", '"en"'));
  await page.goto(route);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.evaluate((data) => {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "/tools/ebook-reader/share";
    form.enctype = "multipart/form-data";
    const input = document.createElement("input");
    input.type = "file";
    input.name = "files";
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(data)], "shared.epub", { type: "application/epub+zip" }));
    input.files = transfer.files;
    form.append(input);
    document.body.append(form);
    form.submit();
  }, bytes);
  await expect(page.frameLocator("iframe[title='Book chapter']").getByText("Trăm năm", { exact: false })).toBeVisible();
  await expect(page).toHaveURL(/#book=[a-f0-9]{64}$/);
});

test("chapter edge clicks leave page turns to the keyboard and buttons", async ({ page }) => {
  const chapter = await read(page);
  const calls = await page.locator("foliate-view").evaluateHandle((element) => {
    const reader = element as HTMLElement & { goLeft(): Promise<void>; goRight(): Promise<void> };
    const state = { turns: [] as string[], completion: Promise.resolve() };
    for (const direction of ["goLeft", "goRight"] as const) {
      const turn = reader[direction].bind(reader);
      reader[direction] = () => {
        state.turns.push(direction);
        state.completion = turn();
        return state.completion;
      };
    }
    return state;
  });
  const frame = await page.locator("iframe[title='Book chapter']").boundingBox();
  expect(frame).not.toBeNull();
  for (const edge of [0.1, 0.9]) {
    await page.mouse.click(frame!.x + edge * frame!.width, frame!.y + frame!.height / 2);
  }
  expect(await calls.evaluate(({ turns }) => turns)).toEqual([]);
  await expect(chapter.getByText("Trăm năm", { exact: false })).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await calls.evaluate(({ completion }) => completion);
  await expect(chapter.getByText("Trải qua", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(chapter.getByText("Trăm năm", { exact: false })).toBeVisible();
});
