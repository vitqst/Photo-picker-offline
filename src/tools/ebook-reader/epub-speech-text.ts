export interface EpubSentence {
  text: string;
  range: Range;
  anchorAt(offset: number): Range;
}

const blocks = "address,article,aside,blockquote,caption,dd,div,dl,dt,figcaption,figure,footer,h1,h2,h3,h4,h5,h6,header,li,main,nav,ol,p,pre,section,table,td,th,tr,ul";
const ignored = "script,style,template,noscript,rt,rp,[hidden],[aria-hidden='true']";
export const svgNamespace = "http://www.w3.org/2000/svg";
const ignoredSvg = "defs,desc,metadata,title,symbol,clipPath,mask,pattern";

export function speechLanguage(language?: string): string | undefined {
  try {
    return Intl.getCanonicalLocales(language?.trim().replaceAll("_", "-") || [])[0];
  } catch {
    return undefined;
  }
}

function* textBlocks(doc: Document) {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT |
    NodeFilter.SHOW_CDATA_SECTION, {
    acceptNode(node) {
      if (node.nodeType !== Node.ELEMENT_NODE) return NodeFilter.FILTER_ACCEPT;
      const element = node as HTMLElement;
      if (element.matches(ignored) || (element.namespaceURI === svgNamespace && element.matches(ignoredSvg)) ||
          element.style?.display === "none" ||
          element.style?.visibility === "hidden") return NodeFilter.FILTER_REJECT;
      return element.matches("br,hr") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });

  let nodes: CharacterData[] = [];
  let block: Element | null | undefined;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const lineBreak = node.nodeType === Node.ELEMENT_NODE;
    const parent = node.parentElement;
    const parentBlock = parent?.namespaceURI === svgNamespace ? parent.closest("text") : parent?.closest(blocks);
    if (parent?.namespaceURI === svgNamespace && !parentBlock) continue;
    if ((lineBreak || parentBlock !== block) && nodes.length) {
      yield nodes;
      nodes = [];
    }
    block = parentBlock;
    if (!lineBreak && (node as CharacterData).length) nodes.push(node as CharacterData);
  }
  if (nodes.length) yield nodes;
}

function* fallbackSegments(text: string) {
  // Include closing quotes and brackets with the sentence that precedes them.
  for (const match of text.matchAll(/.+?(?:[.!?…]+["'»”’\])}]*(?=\s|$)|[。！？]+["'»”’」』\])}]*|$)/gs)) {
    yield { segment: match[0], index: match.index };
  }
}

export function* epubSentences(doc: Document, language?: string): Generator<EpubSentence> {
  if (!doc.body || doc.body.matches(ignored)) return;
  const segmenter = typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(speechLanguage(language), { granularity: "sentence" })
    : undefined;

  for (const nodes of textBlocks(doc)) {
    let length = 0;
    const runs = nodes.map((node) => {
      const start = length;
      length += node.length;
      return { node, start, end: length };
    });
    const text = nodes.map((node) => node.data).join("");

    function runAt(offset: number) {
      let low = 0;
      let high = runs.length - 1;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (offset < runs[middle].end) high = middle;
        else low = middle + 1;
      }
      return runs[low];
    }

    function makeRange(start: number, end: number) {
      const first = runAt(start);
      const last = runAt(end - 1);
      const range = doc.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      return range;
    }

    for (const { segment, index } of segmenter?.segment(text) ?? fallbackSegments(text)) {
      const trimmed = segment.trim();
      if (!/[\p{L}\p{N}\p{S}]/u.test(trimmed)) continue;
      const start = index + segment.length - segment.trimStart().length;
      yield {
        text: trimmed,
        range: makeRange(start, start + trimmed.length),
        anchorAt(offset) {
          const position = Math.min(trimmed.length - 1, offset);
          const width = trimmed.codePointAt(position)! > 0xffff ? 2 : 1;
          return makeRange(start + position, start + position + width);
        },
      };
    }
  }
}
