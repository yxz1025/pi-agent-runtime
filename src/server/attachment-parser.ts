import { inflateRawSync, inflateSync } from "node:zlib";

function stripNullBytes(text: string): string {
  return text.replace(/\u0000/g, "");
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

/**
 * Minimal pure-Node ZIP entry map reader (STORE=0, DEFLATE=8) for .xlsx / .docx.
 */
function unzipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  const minPos = Math.max(0, buf.length - 65557);
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) return entries;

  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  let offset = buf.readUInt32LE(eocdPos + 16);

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf
      .subarray(offset + 46, offset + 46 + nameLen)
      .toString("utf8")
      .replace(/\\/g, "/");
    offset += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith("/")) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compSlice = buf.subarray(dataStart, dataStart + compSize);
    try {
      const data =
        method === 0 ? Buffer.from(compSlice) : method === 8 ? inflateRawSync(compSlice) : null;
      if (data) entries.set(name, data);
    } catch {
      // skip corrupt entry
    }
  }
  return entries;
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export function parseXlsxBuffer(buf: Buffer, maxRowsPerSheet = 400): string {
  const entries = unzipEntries(buf);
  if (entries.size === 0) {
    throw new Error("无法解压 Excel 文件（仅支持标准 .xlsx 格式）");
  }

  // 1. Parse sharedStrings.xml
  const sharedStrings: string[] = [];
  const ssBuf = entries.get("xl/sharedStrings.xml");
  if (ssBuf) {
    const ssXml = ssBuf.toString("utf8");
    const siMatches = ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      const inner = m[1];
      const tParts: string[] = [];
      for (const tm of inner.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)) {
        tParts.push(decodeXmlEntities(tm[1]));
      }
      sharedStrings.push(tParts.join(""));
    }
  }

  // 2. Parse workbook.xml for sheet names
  const sheetNames: string[] = [];
  const wbBuf = entries.get("xl/workbook.xml");
  if (wbBuf) {
    const wbXml = wbBuf.toString("utf8");
    for (const m of wbXml.matchAll(/<sheet\b[^>]*name="([^"]+)"/g)) {
      sheetNames.push(decodeXmlEntities(m[1]));
    }
  }

  // 3. Collect worksheet files in order
  const sheetFiles = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  if (sheetFiles.length === 0) {
    throw new Error("Excel 文件中未找到工作表数据");
  }

  const sections: string[] = [];
  sheetFiles.forEach((sheetPath, sheetIdx) => {
    const xml = entries.get(sheetPath)!.toString("utf8");
    const sheetTitle = sheetNames[sheetIdx] || `Sheet${sheetIdx + 1}`;
    const rows: string[][] = [];
    let maxCol = 0;

    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const rowXml = rowMatch[1];
      const cells = new Map<number, string>();
      let seqCol = 0;

      for (const cellMatch of rowXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cellMatch[1];
        const body = cellMatch[2];
        const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
        const colIdx = refMatch ? colLettersToIndex(refMatch[1].toUpperCase()) : seqCol;
        seqCol = colIdx + 1;

        const typeMatch = attrs.match(/\bt="([^"]+)"/);
        const cellType = typeMatch ? typeMatch[1] : "";

        let val = "";
        if (cellType === "s") {
          const vMatch = body.match(/<v>([^<]*)<\/v>/);
          const ssIdx = vMatch ? Number(vMatch[1]) : -1;
          val = ssIdx >= 0 && ssIdx < sharedStrings.length ? sharedStrings[ssIdx] : "";
        } else if (cellType === "inlineStr") {
          const parts: string[] = [];
          for (const tm of body.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)) {
            parts.push(decodeXmlEntities(tm[1]));
          }
          val = parts.join("");
        } else {
          const vMatch = body.match(/<v>([^<]*)<\/v>/);
          val = vMatch ? decodeXmlEntities(vMatch[1]) : "";
        }

        const clean = stripNullBytes(val).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
        if (clean) {
          cells.set(colIdx, clean);
          if (colIdx > maxCol) maxCol = colIdx;
        }
      }

      if (cells.size > 0) {
        const rowArr: string[] = [];
        for (let c = 0; c <= maxCol; c++) {
          rowArr.push(cells.get(c) ?? "");
        }
        rows.push(rowArr);
      }
      if (rows.length >= maxRowsPerSheet + 1) break;
    }

    if (rows.length === 0) {
      sections.push(`### 工作表: ${sheetTitle}\n（空表）`);
      return;
    }

    // Pad all rows to same width
    const colCount = Math.min(maxCol + 1, 40);
    const norm = (r: string[]) =>
      Array.from({ length: colCount }, (_, i) => r[i] ?? "");
    const header = norm(rows[0]);
    const bodyRows = rows.slice(1, maxRowsPerSheet + 1).map(norm);
    const mdLines = [
      `### 工作表: ${sheetTitle}（展示 ${bodyRows.length} 行数据）`,
      `| ${header.join(" | ")} |`,
      `| ${header.map(() => "---").join(" | ")} |`,
      ...bodyRows.map((r) => `| ${r.join(" | ")} |`),
    ];
    if (rows.length > maxRowsPerSheet) {
      mdLines.push(`> 注：数据行数较多，此处预览前 ${maxRowsPerSheet} 行；如需完整处理请结合沙箱脚本读取原文件。`);
    }
    sections.push(mdLines.join("\n"));
  });

  return stripNullBytes(sections.join("\n\n"));
}

export function parseDocxBuffer(buf: Buffer): string {
  const entries = unzipEntries(buf);
  const docBuf = entries.get("word/document.xml");
  if (!docBuf) {
    throw new Error("无法解析 Word 文档（仅支持 .docx 格式）");
  }
  const xml = docBuf.toString("utf8");
  const paragraphs: string[] = [];
  for (const pm of xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const parts: string[] = [];
    for (const tm of pm[1].matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g)) {
      parts.push(decodeXmlEntities(tm[1]));
    }
    const line = parts.join("").trim();
    if (line) paragraphs.push(line);
  }
  return stripNullBytes(paragraphs.join("\n"));
}

/**
 * Lightweight pure-Node PDF text extractor (handles uncompressed & FlateDecode text streams).
 */
export function parsePdfBuffer(buf: Buffer): string {
  const raw = buf.toString("latin1");
  const chunks: string[] = [];

  const extractPdfStrings = (streamText: string) => {
    for (const m of streamText.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)) {
      const s = m[1]
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "")
        .replace(/\\t/g, "\t")
        .replace(/\\\(/g, "(")
        .replace(/\\\)/g, ")")
        .replace(/\\\\/g, "\\");
      if (s.trim()) chunks.push(s);
    }
    for (const m of streamText.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
      const inner = m[1];
      const parts: string[] = [];
      for (const sm of inner.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)) {
        parts.push(
          sm[1]
            .replace(/\\\(/g, "(")
            .replace(/\\\)/g, ")")
            .replace(/\\\\/g, "\\"),
        );
      }
      if (parts.join("").trim()) chunks.push(parts.join(""));
    }
  };

  for (const sm of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const startIdx = (sm.index ?? 0) + sm[0].indexOf("\n") + 1;
    const endIdx = (sm.index ?? 0) + sm[0].lastIndexOf("endstream");
    const slice = buf.subarray(startIdx, endIdx);
    let text = "";
    try {
      text = inflateSync(slice).toString("utf8");
    } catch {
      try {
        text = slice.toString("utf8");
      } catch {
        continue;
      }
    }
    extractPdfStrings(text);
    if (chunks.length > 4000) break;
  }

  const joined = stripNullBytes(chunks.join(" ").replace(/\s{2,}/g, " ").trim());
  if (!joined) {
    return "（该 PDF 为扫描图片或使用了特殊字体编码，未能直接提取纯文本；如开启沙箱可通过 Python 脚本或转为截图上传解析。）";
  }
  return joined;
}

export interface ParsedAttachmentResult {
  name: string;
  extractedText: string;
  rawBuffer?: Buffer;
}

export function parseUploadedAttachment(input: {
  name: string;
  content?: string;
  contentBase64?: string;
}): ParsedAttachmentResult {
  const name = stripNullBytes(input.name || "attachment").trim() || "attachment";
  const lower = name.toLowerCase();

  if (input.contentBase64) {
    const buf = Buffer.from(input.contentBase64, "base64");
    if (lower.endsWith(".xlsx")) {
      return { name, extractedText: parseXlsxBuffer(buf), rawBuffer: buf };
    }
    if (lower.endsWith(".docx")) {
      return { name, extractedText: parseDocxBuffer(buf), rawBuffer: buf };
    }
    if (lower.endsWith(".pdf")) {
      return { name, extractedText: parsePdfBuffer(buf), rawBuffer: buf };
    }
    if (lower.endsWith(".xls")) {
      return {
        name,
        extractedText: "（旧版 .xls 二进制格式暂不支持直接文本解析，建议另存为 .xlsx 或 .csv 后上传，或在开启沙箱的 Agent 中用 Python 读取 /workspace/uploads/ 原文件。）",
        rawBuffer: buf,
      };
    }
    return {
      name,
      extractedText: stripNullBytes(buf.toString("utf8")).slice(0, 50_000),
      rawBuffer: buf,
    };
  }

  return {
    name,
    extractedText: stripNullBytes(input.content ?? "").slice(0, 50_000),
  };
}
