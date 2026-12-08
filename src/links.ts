import * as path from 'path';

/** A range to select in the editor (1-based). */
export interface LineRange {
  startLine: number;
  startColumn?: number;
  endLine?: number;
  endColumn?: number;
}

/**
 * Parses a line fragment the same way the Markdown preview does:
 * `L10`, `L10,5`, `L10-L20`, `L10-20`, `L10,5-L20,3` (the leading `#` is optional).
 */
export function parseLineFragment(fragment: string | undefined): LineRange | undefined {
  if (!fragment) return undefined;
  const m = /^#?L(\d+)(?:,(\d+))?(?:-L?(\d+)(?:,(\d+))?)?$/i.exec(fragment);
  if (!m) return undefined;
  const range: LineRange = { startLine: Number(m[1]) };
  if (range.startLine < 1) return undefined;
  if (m[2]) range.startColumn = Number(m[2]);
  if (m[3]) range.endLine = Number(m[3]);
  if (m[4]) range.endColumn = Number(m[4]);
  return range;
}

/**
 * Maps a URL path (`/sub/a%20b.html`) to a file path under the root.
 * Returns undefined if it would leave the root or cannot be decoded.
 */
export function resolveUrlPath(root: string, urlPath: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split(/[?#]/)[0]);
  } catch {
    return undefined;
  }
  if (decoded.includes('\0')) return undefined;
  const normalizedRoot = path.resolve(root);
  const resolved = path.resolve(normalizedRoot, '.' + path.posix.sep + decoded.replace(/^\/+/, ''));
  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) return undefined;
  return resolved;
}

/** Maps a file path under the root to a URL path (each segment encoded). */
export function toUrlPath(root: string, filePath: string): string {
  const rel = path.relative(path.resolve(root), path.resolve(filePath));
  return '/' + rel.split(path.sep).filter(Boolean).map(encodeURIComponent).join('/');
}

export function isHtmlPath(p: string): boolean {
  return /\.html?$/i.test(p);
}

/** Whether `filePath` is `dir` itself or inside it. */
export function isInside(dir: string, filePath: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(filePath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * The folder that `/` maps to for a file.
 * `setting` (htmlQuickPreview.root) is a folder relative to the workspace folder, or an absolute path;
 * it is used only when the file is inside it. Otherwise the workspace folder, or the file's own folder.
 */
export function chooseRoot(filePath: string, workspaceFolder: string | undefined, setting: string | undefined): string {
  const fallback = path.resolve(workspaceFolder ?? path.dirname(filePath));
  const value = (setting ?? '').trim();
  if (!value) return fallback;
  if (!path.isAbsolute(value) && !workspaceFolder) return fallback;
  const candidate = path.resolve(workspaceFolder ?? '/', value);
  return isInside(candidate, filePath) ? candidate : fallback;
}
