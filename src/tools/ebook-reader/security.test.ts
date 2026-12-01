import { describe, expect, it } from "vitest";
import { checkEpubEncryption, sanitizeChapter } from "./security";

describe("book content boundary", () => {
  it("rejects DRM and permits known font obfuscation declarations", () => {
    expect(() => checkEpubEncryption('<encryption><EncryptionMethod Algorithm="urn:adept"/></encryption>')).toThrow("drm");
    expect(() => checkEpubEncryption('<encryption><EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/></encryption>')).not.toThrow();
  });

  it("keeps text and local images while removing active content and remote resources", () => {
    const doc = sanitizeChapter('<html xmlns="http://www.w3.org/1999/xhtml"><head><meta http-equiv="refresh" content="0; url=https://outside.test"/></head><body><p onclick="x()">Kiều</p><script>bad()</script><iframe src="/secret"/><img src="https://outside.test/track"/><img src="illustration.png"/><a href="javascript:bad()">x</a></body></html>');
    expect(doc.querySelector("p")?.textContent).toBe("Kiều");
    expect(doc.querySelector("p")?.hasAttribute("onclick")).toBe(false);
    expect(doc.querySelector("script,iframe,[http-equiv=refresh],[href^=javascript]")).toBeNull();
    expect([...doc.querySelectorAll("img[src]")].map((img) => img.getAttribute("src"))).toEqual(["illustration.png"]);
    expect(doc.querySelector("[http-equiv='Content-Security-Policy']")?.getAttribute("content")).toContain("default-src 'none'");
  });
  it("adds a restrictive policy to headless chapters", () => {
    const doc = sanitizeChapter('<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Kiều</p></body></html>');
    expect(doc.documentElement.firstElementChild?.querySelector("[http-equiv='Content-Security-Policy']")).not.toBeNull();
  });

  it("wraps a fixed-layout SVG spine item in a protected XHTML document", () => {
    const doc = sanitizeChapter('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 800"><script>bad()</script><text>Nôm</text></svg>', "svg-spine");
    expect(doc.documentElement.localName).toBe("html");
    expect(doc.querySelector("body svg text")?.textContent).toBe("Nôm");
    expect(doc.querySelector("script")).toBeNull();
    expect(doc.querySelector("head meta[name=viewport]")?.getAttribute("content")).toBe("width=600,height=800");
  });

  it("rejects an XHTML spine document whose root cannot carry a chapter policy", () => {
    expect(() => sanitizeChapter('<div xmlns="http://www.w3.org/1999/xhtml">Kiều</div>')).toThrow("corrupt");
    const doc = sanitizeChapter('<div xmlns="http://www.w3.org/1999/xhtml">Kiều</div>', "legacy-html");
    expect(doc.querySelector("body")?.textContent).toBe("Kiều");
    expect(doc.querySelector("head meta[http-equiv]")).not.toBeNull();
  });

});
