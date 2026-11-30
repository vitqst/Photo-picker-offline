const HTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";
const CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline' blob:; img-src blob: data:; font-src blob:; base-uri 'none'; form-action 'none'";
const htmlTags = new Set("html head body title style link a abbr address article aside b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q rp rt ruby s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr".split(" "));
const svgTags = new Set("svg g path circle ellipse rect line polyline polygon text tspan defs title desc image".split(" "));
const attributes = new Set("id class lang dir role title alt width height align colspan rowspan scope start value type rel style name viewBox d x y x1 x2 y1 y2 cx cy r rx ry points fill stroke stroke-width transform opacity preserveAspectRatio".split(" "));
const fontObfuscation = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);
const sourceIsLocal = (value: string) => Boolean(value) &&
  !/^(?:[a-z][a-z\d+.-]*:|[/\\])|[\u0000-\u0020\\]/i.test(value.trim());

export function checkEpubEncryption(text?: string) {
  if (!text) return;
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("corrupt");
  const methods = [...doc.getElementsByTagNameNS("*", "EncryptionMethod")];
  const encrypted = [...doc.getElementsByTagNameNS("*", "EncryptedData")];
  if (!methods.length || methods.length < encrypted.length ||
    methods.some((method) => !fontObfuscation.has(method.getAttribute("Algorithm") ?? ""))) {
    throw new Error("drm");
  }
}

export function sanitizeChapter(text: string, mode?: "svg-spine" | "svg-asset" | "legacy-html") {
  let doc = new DOMParser().parseFromString(text, "application/xhtml+xml");
  if (mode === "legacy-html" && (doc.querySelector("parsererror") || doc.documentElement.namespaceURI !== HTML || doc.documentElement.localName !== "html")) {
    // Template content stays inert until it has been rebuilt and filtered.
    const template = document.createElement("template");
    template.innerHTML = text;
    doc = new DOMParser().parseFromString(`<html xmlns="${HTML}"><head/><body/></html>`, "application/xhtml+xml");
    doc.querySelector("body")?.append(doc.importNode(template.content, true));
  }
  if (doc.querySelector("parsererror") || !doc.documentElement) throw new Error("corrupt");
  for (const node of [...doc.childNodes]) {
    if (node !== doc.documentElement) node.remove();
  }
  const walker = doc.createTreeWalker(doc.documentElement, NodeFilter.SHOW_PROCESSING_INSTRUCTION);
  const instructions: Node[] = [];
  while (walker.nextNode()) instructions.push(walker.currentNode);
  instructions.forEach((node) => node.parentNode?.removeChild(node));
  for (const el of [...doc.querySelectorAll("*")]) {
    const name = el.localName;
    const tags = el.namespaceURI === SVG ? svgTags : htmlTags;
    if (![HTML, SVG].includes(el.namespaceURI ?? "") || !tags.has(name) ||
      (name === "link" && el.getAttribute("rel") !== "stylesheet")) {
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      const value = attr.value.trim();
      if ((attr.name === "href" || attr.name === "xlink:href") && ["a", "link", "image"].includes(name)) {
        if (sourceIsLocal(value) || (name === "a" && /^https?:\/\//i.test(value))) continue;
      } else if (el.namespaceURI === SVG && (attr.name === "style" ||
        (/url\(/i.test(value) && !/^url\(#[\w.-]+\)$/i.test(value)))) {
        // SVG presentation attributes may contain URLs.
      } else if (attr.name === "src" && name === "img" && sourceIsLocal(value)) continue;
      else if (attributes.has(attr.name) || attr.name === "xml:lang" || attr.name === "xmlns" ||
          attr.name.startsWith("xmlns:") || attr.name.startsWith("aria-")) continue;
      el.removeAttributeNode(attr);
    }
  }
  if (!doc.documentElement) throw new Error("corrupt");
  if (mode === "svg-spine") {
    const image = doc.documentElement;
    if (image.namespaceURI !== SVG || image.localName !== "svg") throw new Error("corrupt");
    const dimensions = image.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
    const width = dimensions?.[2] ?? Number(image.getAttribute("width"));
    const height = dimensions?.[3] ?? Number(image.getAttribute("height"));
    doc = new DOMParser().parseFromString(`<html xmlns="${HTML}"><head/><body style="margin:0"/></html>`, "application/xhtml+xml");
    doc.querySelector("body")?.append(doc.importNode(image, true));
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      const viewport = doc.createElementNS(HTML, "meta");
      viewport.setAttribute("name", "viewport");
      viewport.setAttribute("content", `width=${width},height=${height}`);
      doc.querySelector("head")?.append(viewport);
    }
  }
  if (mode === "svg-asset") {
    if (doc.documentElement.namespaceURI !== SVG || doc.documentElement.localName !== "svg") throw new Error("corrupt");
    return doc;
  }
  if (doc.documentElement.namespaceURI !== HTML || doc.documentElement.localName !== "html" ||
    !doc.querySelector("html > body")) throw new Error("corrupt");
  let head = doc.querySelector("head");
  if (!head) {
    head = doc.createElementNS(HTML, "head");
    doc.documentElement.prepend(head);
  }
  {
    const policy = doc.createElementNS(HTML, "meta");
    policy.setAttribute("http-equiv", "Content-Security-Policy");
    policy.setAttribute("content", CSP);
    head.prepend(policy);
  }
  return doc;
}
