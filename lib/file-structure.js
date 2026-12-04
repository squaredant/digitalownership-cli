// Shared with the browser verifier. Keep both packaged copies in sync.
import { unzipSync } from "fflate";

const officeFormats = {
  docx: ["word/document.xml", "word/", "word/settings.xml"],
  xlsx: ["xl/workbook.xml", "xl/", "xl/calcChain.xml"],
  pptx: ["ppt/presentation.xml", "ppt/", ""],
};
const odfTypes = new Map([
  ["application/vnd.oasis.opendocument.text", "odt"],
  ["application/vnd.oasis.opendocument.spreadsheet", "ods"],
  ["application/vnd.oasis.opendocument.presentation", "odp"],
  ["application/vnd.oasis.opendocument.graphics", "odg"],
]);
const volatileOdf = new Set(["meta.xml", "settings.xml", "styles.xml"]);

export function inspectFileStructure(bytes) {
  // PDF readers can accept a PDF header within the first 1024 bytes.
  const header = new TextDecoder().decode(bytes.subarray(0, 1032));
  const pdfOffset = header.search(/%PDF-[12]\.\d[\r\n]/);
  const startsWithZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!startsWithZip) return { format: pdfOffset >= 0 && pdfOffset < 1024 ? "pdf" : "" };

  const names = new Set();
  let metadata;
  try {
    // Inspect directory entries and read only the small OpenDocument type
    // marker. Ordinary archives never require extraction.
    metadata = unzipSync(bytes, { filter: ({ name, originalSize }) => {
      if (!name.endsWith("/")) names.add(name);
      return name === "mimetype" && originalSize <= 128;
    } });
  } catch {
    return { format: "" };
  }
  const mime = metadata.mimetype && new TextDecoder().decode(metadata.mimetype).trim();
  const odf = odfTypes.get(mime);
  if (odf && (names.has("content.xml") || names.has("META-INF/manifest.xml"))) {
    return {
      format: odf,
      includedEntries: [...names].filter((name) => !volatileOdf.has(name) && !name.startsWith("Thumbnails/")).sort(),
    };
  }
  if (names.has("[Content_Types].xml")) {
    const matches = Object.entries(officeFormats).filter(([, [required]]) => names.has(required));
    if (matches.length === 1) {
      const [[format, [, prefix, volatile]]] = matches;
      return { format, includedEntries: [...names].filter((name) => name.startsWith(prefix) && name !== volatile).sort() };
    }
  }
  return { format: "zip" };
}

export function readFingerprintEntries(bytes, includedEntries) {
  const included = new Set(includedEntries);
  return unzipSync(bytes, { filter: ({ name }) => included.has(name) });
}
