import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PdfImageTool from "./PdfImageTool";

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
}

describe("PDF ↔ image tool", () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal("Worker", FakeWorker);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:conversion");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends a local PDF to the rendering worker and downloads its result", async () => {
    const view = render(<PdfImageTool locale="en" />);
    fireEvent.change(screen.getByLabelText("PDF file"), {
      target: {
        files: [new File(["pdf"], "doc.pdf", { type: "application/pdf" })],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Convert" }));

    await waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
    const worker = FakeWorker.instances[0];
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "convert", mode: "pdf-to-image", range: "" }),
      expect.any(Array),
    );
    worker.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "result",
          id: 1,
          bytes: new Uint8Array([1]).buffer,
          name: "page-1.png",
          mimeType: "image/png",
        },
      }),
    );
    expect(
      await screen.findByRole("link", { name: "Download page-1.png" }),
    ).toHaveAttribute("href", "blob:conversion");
    view.unmount();
    expect(worker.terminate).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:conversion");
  });

  it("exposes image-to-PDF, cancellation, and Vietnamese privacy controls", () => {
    render(<PdfImageTool locale="vi" />);
    fireEvent.click(screen.getByRole("radio", { name: "Ảnh sang PDF" }));
    expect(screen.getByLabelText("Các ảnh")).toHaveAttribute("multiple");
    expect(screen.getByText(/không rời khỏi trình duyệt/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hủy xử lý" })).toBeDisabled();
  });
});

describe("image preparation", () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal("Worker", FakeWorker);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("previews images, rotates independently and sends compression settings", async () => {
    const view = render(<PdfImageTool locale="en" />);
    fireEvent.click(screen.getByRole("radio", { name: "Images to PDF" }));
    fireEvent.change(screen.getByLabelText("Images"), { target: { files: [
      new File(["png"], "first.png", { type: "image/png" }),
      new File(["jpg"], "second.jpg", { type: "image/jpeg" }),
    ] } });
    expect(screen.getByRole("img", { name: "first.png" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Rotate first.png clockwise" }));
    expect(screen.getByRole("img", { name: "first.png" })).toHaveStyle({ transform: "rotate(90deg)" });
    expect(screen.getByRole("img", { name: "second.jpg" })).toHaveStyle({ transform: "rotate(0deg)" });
    fireEvent.change(screen.getByLabelText("Image compression"), { target: { value: "balanced" } });
    fireEvent.click(screen.getByRole("button", { name: "Convert" }));
    await waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
    expect(FakeWorker.instances[0].postMessage).toHaveBeenCalledWith(expect.objectContaining({
      compression: "balanced", files: [expect.objectContaining({ rotation: 90 }), expect.objectContaining({ rotation: 0 })],
    }), expect.any(Array));
    fireEvent.click(screen.getByRole("button", { name: "Cancel processing" }));
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Convert" })).toBeEnabled();
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  });

  it("previews landscape pages and exports the chosen order with each image's rotation", async () => {
    render(<PdfImageTool locale="en" />);
    fireEvent.click(screen.getByRole("radio", { name: "Images to PDF" }));
    fireEvent.change(screen.getByLabelText("Images"), { target: { files: [
      new File(["png"], "first.png", { type: "image/png" }),
      new File(["png"], "second.png", { type: "image/png" }),
    ] } });
    expect(screen.getByRole("button", { name: "Move first.png up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move second.png down" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Page orientation"), { target: { value: "landscape" } });
    expect(screen.getByRole("img", { name: "first.png" }).parentElement).toHaveStyle({ aspectRatio: "841.89 / 595.28" });
    fireEvent.click(screen.getByRole("button", { name: "Rotate first.png clockwise" }));
    fireEvent.click(screen.getByRole("button", { name: "Move first.png down" }));
    expect(screen.getAllByRole("img").map(img => img.getAttribute("alt"))).toEqual(["second.png", "first.png"]);
    expect(screen.getByRole("img", { name: "first.png" })).toHaveStyle({ transform: "rotate(90deg)" });
    fireEvent.click(screen.getByRole("button", { name: "Convert" }));
    await waitFor(() => expect(FakeWorker.instances).toHaveLength(1));
    expect(FakeWorker.instances[0].postMessage).toHaveBeenCalledWith(expect.objectContaining({
      orientation: "landscape", files: [expect.objectContaining({ name: "second.png", rotation: 0 }), expect.objectContaining({ name: "first.png", rotation: 90 })],
    }), expect.any(Array));
    expect(screen.getByRole("button", { name: "Move first.png up" })).toBeDisabled();
  });

  it("clears previews and rotation on replacement and exposes Vietnamese compression copy", () => {
    render(<PdfImageTool locale="vi" />);
    fireEvent.click(screen.getByRole("radio", { name: "Ảnh sang PDF" }));
    const input = screen.getByLabelText("Các ảnh");
    fireEvent.change(input, { target: { files: [new File(["png"], "a.png", { type: "image/png" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Xoay a.png theo chiều kim đồng hồ" }));
    fireEvent.change(input, { target: { files: [new File(["png"], "b.png", { type: "image/png" })] } });
    expect(screen.queryByRole("img", { name: "a.png" })).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "b.png" })).toHaveStyle({ transform: "rotate(0deg)" });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
    expect(screen.getByLabelText("Nén ảnh")).toHaveValue("off");
  });
});
