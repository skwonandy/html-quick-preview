import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';
import { INJECT_SCRIPT } from './inject';
import { resolveUrlPath, toUrlPath } from './links';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
};

export function contentTypeOf(filePath: string): string {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

const INJECT_TAG = '<script src="/__preview/inject.js"></script>';

/** Inserts the injected script tag before </body> (or at the end if there is none). */
export function injectIntoHtml(html: string): string {
  const idx = html.toLowerCase().lastIndexOf('</body>');
  if (idx === -1) return html + INJECT_TAG;
  return html.slice(0, idx) + INJECT_TAG + html.slice(idx);
}

/** Injects into raw bytes, whatever the encoding (latin1 maps one byte to one char, so indexes are byte offsets). */
export function injectIntoHtmlBuffer(data: Buffer): Buffer {
  const idx = data.toString('latin1').toLowerCase().lastIndexOf('</body>');
  const tag = Buffer.from(INJECT_TAG, 'latin1');
  if (idx === -1) return Buffer.concat([data, tag]);
  return Buffer.concat([data.subarray(0, idx), tag, data.subarray(idx)]);
}

/** Whether the first 1024 bytes contain a <meta charset> or an http-equiv charset. */
export function hasCharsetMeta(data: Buffer): boolean {
  return /<meta[^>]+charset\s*=/i.test(data.subarray(0, 1024).toString('latin1'));
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;color:#333}a{color:#0366d6}li{margin:.2rem 0}code{background:#f3f3f3;padding:.1rem .3rem;word-break:break-all}.hint{color:#666;font-size:.9rem}</style>
</head><body>${body}</body></html>`;
}

/**
 * HTTP server for the preview. Serves files under the root (the workspace folder).
 */
export class PreviewServer {
  private server: http.Server | undefined;
  private clients = new Set<http.ServerResponse>();
  private _root: string;

  constructor(root: string) {
    this._root = path.resolve(root);
  }

  get root(): string {
    return this._root;
  }

  set root(value: string) {
    this._root = path.resolve(value);
  }

  get port(): number {
    return (this.server?.address() as AddressInfo | null)?.port ?? 0;
  }

  start(): Promise<number> {
    if (this.server) return Promise.resolve(this.port);
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.handle(req, res));
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        this.server = server;
        resolve(this.port);
      });
    });
  }

  stop(): void {
    for (const c of this.clients) c.end();
    this.clients.clear();
    this.server?.close();
    this.server = undefined;
  }

  /** Tells every open page to reload. */
  reload(): void {
    for (const c of this.clients) c.write('event: reload\ndata: \n\n');
  }

  /** The file for a URL path (index.html for a directory), or undefined. */
  fileForUrlPath(urlPath: string): string | undefined {
    const p = resolveUrlPath(this._root, urlPath);
    if (!p) return undefined;
    try {
      const st = fs.statSync(p);
      if (st.isFile()) return p;
      if (st.isDirectory()) {
        for (const name of ['index.html', 'index.htm']) {
          const index = path.join(p, name);
          if (fs.existsSync(index)) return index;
        }
      }
    } catch {
      // Not found.
    }
    return undefined;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url ?? '/', 'http://localhost');
    res.setHeader('Cache-Control', 'no-store');

    if (url.pathname === '/__preview/inject.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(INJECT_SCRIPT);
      return;
    }
    if (url.pathname === '/__preview/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      this.clients.add(res);
      req.on('close', () => this.clients.delete(res));
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }

    const target = resolveUrlPath(this._root, url.pathname);
    if (!target) {
      this.sendHtml(
        res,
        403,
        page('403', `<h1>403</h1><p>Only files inside the preview root can be opened.</p>${this.rootHint()}`),
      );
      return;
    }

    let st: fs.Stats;
    try {
      st = fs.statSync(target);
    } catch {
      this.sendHtml(
        res,
        404,
        page(
          '404',
          `<h1>404</h1><p><code>${escapeHtml(safeDecode(url.pathname))}</code> was not found.</p>` +
            `<p>Looked for <code>${escapeHtml(target)}</code>.</p>${this.rootHint()}`,
        ),
      );
      return;
    }

    if (st.isDirectory()) {
      if (!url.pathname.endsWith('/')) {
        res.writeHead(301, { Location: url.pathname + '/' + url.search }).end();
        return;
      }
      const index = ['index.html', 'index.htm'].map((n) => path.join(target, n)).find((p) => fs.existsSync(p));
      if (index) {
        this.sendFile(res, index, req.method === 'HEAD');
      } else {
        this.sendHtml(res, 200, this.listing(target));
      }
      return;
    }
    this.sendFile(res, target, req.method === 'HEAD');
  }

  /** Explains where paths are resolved from, for the 403 / 404 pages. */
  private rootHint(): string {
    return (
      `<p class="hint">Paths starting with <code>/</code> are resolved from the preview root ` +
      `<code>${escapeHtml(this._root)}</code>. To use another folder (for example a site in a subfolder), ` +
      `set <code>htmlQuickPreview.root</code> in the settings.</p>`
    );
  }

  private listing(dir: string): string {
    const rel = toUrlPath(this._root, dir);
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      // Unreadable.
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    const items = entries
      .filter((e) => e.name !== '.git' && e.name !== 'node_modules')
      .map((e) => {
        const name = e.name + (e.isDirectory() ? '/' : '');
        return `<li><a href="${encodeURIComponent(e.name)}${e.isDirectory() ? '/' : ''}">${escapeHtml(name)}</a></li>`;
      })
      .join('');
    const up = rel === '/' ? '' : '<li><a href="../">../</a></li>';
    const title = decodeURIComponent(rel === '/' ? '/' : rel + '/');
    return page(title, `<h1>${escapeHtml(title)}</h1><ul>${up}${items}</ul>`);
  }

  private sendHtml(res: http.ServerResponse, status: number, html: string): void {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(injectIntoHtml(html));
  }

  private sendFile(res: http.ServerResponse, filePath: string, headOnly: boolean): void {
    const type = contentTypeOf(filePath);
    fs.readFile(filePath, (err, data) => {
      if (err) {
        this.sendHtml(res, 500, page('500', `<h1>500</h1><p>${escapeHtml(err.message)}</p>`));
        return;
      }
      let body: Buffer = data;
      let contentType = type;
      if (type.startsWith('text/html')) {
        body = injectIntoHtmlBuffer(data);
        // Leave the charset to <meta charset> when present (so Shift_JIS etc. pages read correctly).
        if (hasCharsetMeta(data)) contentType = 'text/html';
      }
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length });
      res.end(headOnly ? undefined : body);
    });
  }
}
