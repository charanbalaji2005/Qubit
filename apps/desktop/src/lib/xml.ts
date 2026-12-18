// Typed wrappers for the XML studio commands (src-tauri/src/xml.rs, engine
// in crates/qubit-xml). Problems in a document come back as `error` data
// with a line and column; only transport failures throw.
import { invoke } from "@tauri-apps/api/core";
import { errorMessage, isApiError, type ApiError } from "./api";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    if (isApiError(e)) throw e;
    throw { code: "error", message: errorMessage(e) } satisfies ApiError;
  }
}

export interface XmlDiagnostic {
  severity: "error" | "warning";
  /** 1-based; 0 means the problem is in the query, not the document. */
  line: number;
  column: number;
  message: string;
  snippet: string;
}

export interface XmlStats {
  bytes: number;
  lines: number;
  root: string;
  elements: number;
  attributes: number;
  textNodes: number;
  comments: number;
  processingInstructions: number;
  maxDepth: number;
  namespaces: { prefix: string; uri: string }[];
  hasDoctype: boolean;
  parseMicros: number;
}

export interface XmlReport { ok: boolean; diagnostics: XmlDiagnostic[]; stats: XmlStats | null }
export interface XmlOutput { output: string | null; error: XmlDiagnostic | null; micros: number }

export interface XmlFormatOptions {
  /** Spaces or tabs per level; null minifies. */
  indent: string | null;
  collapseEmpty: boolean;
  keepComments: boolean;
  /** Wrap attributes past this column; 0 never wraps. */
  wrapWidth: number;
}

export interface XmlMatch {
  kind: "element" | "attribute" | "text" | "comment" | "pi" | "document";
  name: string;
  path: string;
  line: number;
  column: number;
  value: string;
  xml: string | null;
}
export interface XmlQueryResult { total: number; truncated: boolean; matches: XmlMatch[]; micros: number }

export const xml = {
  check: (text: string) => call<XmlReport>("xml_check", { text }),
  format: (text: string, options: XmlFormatOptions) => call<XmlOutput>("xml_format", { text, options }),
  minify: (text: string, keepComments = false) => call<XmlOutput>("xml_minify", { text, keepComments }),
  toJson: (text: string) => call<XmlOutput>("xml_to_json", { text }),
  query: (text: string, expr: string) => call<{ result: XmlQueryResult | null; error: XmlDiagnostic | null }>("xml_query", { text, expr }),
  open: (path: string) => call<string>("xml_open", { path }),
  save: (path: string, text: string) => call<void>("xml_save", { path, text }),
};

/** Character offset of a 1-based line and column in `text`, for selecting it in a textarea. */
export function offsetOf(text: string, line: number, column: number): number {
  let off = 0;
  for (let l = 1; l < line; l++) {
    const nl = text.indexOf("\n", off);
    if (nl < 0) return text.length;
    off = nl + 1;
  }
  // Columns count Unicode scalar values; JS strings index UTF-16 units.
  let col = 1;
  while (col < column && off < text.length && text[off] !== "\n") {
    const cp = text.codePointAt(off)!;
    off += cp > 0xffff ? 2 : 1;
    col++;
  }
  return off;
}
