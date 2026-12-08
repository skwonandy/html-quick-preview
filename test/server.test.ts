import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, before, test } from 'node:test';
import { contentTypeOf, hasCharsetMeta, injectIntoHtml, injectIntoHtmlBuffer, PreviewServer } from '../src/server';

let root: string;
let server: PreviewServer;
let port: number;

function get(p: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    // Send the raw path so it is not normalized.
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'html-preview-'));
  root = path.join(base, 'site');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(root, 'empty'));
  fs.writeFileSync(path.join(root, 'index.html'), '<html><body><p>top</p></body></html>');
  fs.writeFileSync(path.join(root, 'sub', 'page.html'), '<p>no body tag</p>');
  fs.writeFileSync(path.join(root, 'style.css'), 'p{}');
  fs.writeFileSync(path.join(root, 'sjis.html'), Buffer.concat([
    Buffer.from('<meta charset="shift_jis"><body>', 'latin1'), Buffer.from([0x93, 0xfa]), Buffer.from('</body>', 'latin1'),
  ]));
  fs.writeFileSync(path.join(base, 'secret.txt'), 'secret');
  server = new PreviewServer(root);
  port = await server.start();
});

after(() => server.stop());

test('serves HTML with the injected script', async () => {
  const r = await get('/index.html');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.body.toString(), '<html><body><p>top</p><script src="/__preview/inject.js"></script></body></html>');
});

test('directories: index.html, redirect without a trailing slash, listing without an index', async () => {
  assert.match((await get('/')).body.toString(), /top/);
  const r = await get('/sub');
  assert.equal(r.status, 301);
  assert.equal(r.headers.location, '/sub/');
  const list = (await get('/empty/')).body.toString();
  assert.match(list, /<h1>\/empty\/<\/h1>/);
  assert.match(list, /href="\.\.\/"/);
});

test('appends the script when there is no </body>', async () => {
  assert.equal((await get('/sub/page.html')).body.toString(), '<p>no body tag</p><script src="/__preview/inject.js"></script>');
});

test('keeps Shift_JIS bytes intact and omits the charset', async () => {
  const r = await get('/sjis.html');
  assert.equal(r.headers['content-type'], 'text/html');
  assert.ok(r.body.includes(Buffer.from([0x93, 0xfa])));
});

test('serves CSS and other files as is', async () => {
  const r = await get('/style.css');
  assert.equal(r.headers['content-type'], 'text/css; charset=utf-8');
  assert.equal(r.body.toString(), 'p{}');
});

test('404 page says where it looked and how to change the root', async () => {
  const body = (await get('/nope.html')).body.toString();
  assert.ok(body.includes(path.join(root, 'nope.html')));
  assert.ok(body.includes(root));
  assert.match(body, /htmlQuickPreview\.root/);
});

test('404 for missing files, 403 outside the root', async () => {
  assert.equal((await get('/nope.html')).status, 404);
  assert.equal((await get('/..%2fsecret.txt')).status, 403);
  // URL normalization turns these into /secret.txt (inside the root), so the outside file is never served.
  assert.equal((await get('/%2e%2e/secret.txt')).status, 404);
  assert.equal((await get('/../secret.txt')).status, 404);
});

test('serves the injected script', async () => {
  const r = await get('/__preview/inject.js');
  assert.equal(r.status, 200);
  assert.match(r.body.toString(), /__htmlPreviewInjected/);
});

test('reload() sends a reload event over SSE', async () => {
  const got = await new Promise<string>((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/__preview/events' }, (res) => {
      let buf = '';
      res.on('data', (c) => {
        buf += c;
        if (buf.includes(': connected')) server.reload();
        if (buf.includes('event: reload')) {
          req.destroy();
          resolve(buf);
        }
      });
    });
    req.on('error', reject);
  });
  assert.match(got, /event: reload/);
});

test('fileForUrlPath: directories map to index.html', () => {
  assert.equal(server.fileForUrlPath('/'), path.join(root, 'index.html'));
  assert.equal(server.fileForUrlPath('/sub/page.html'), path.join(root, 'sub', 'page.html'));
  assert.equal(server.fileForUrlPath('/empty/'), undefined);
  assert.equal(server.fileForUrlPath('/nope'), undefined);
});

test('helpers', () => {
  assert.equal(injectIntoHtml('<BODY>x</BODY>'), '<BODY>x<script src="/__preview/inject.js"></script></BODY>');
  assert.equal(injectIntoHtmlBuffer(Buffer.from('a</body>')).toString(), 'a<script src="/__preview/inject.js"></script></body>');
  assert.ok(hasCharsetMeta(Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=EUC-JP">')));
  assert.ok(!hasCharsetMeta(Buffer.from('<html><body>')));
  assert.equal(contentTypeOf('a.PNG'), 'image/png');
  assert.equal(contentTypeOf('a.unknown'), 'application/octet-stream');
});
