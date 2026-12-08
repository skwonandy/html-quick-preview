import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { chooseRoot, isHtmlPath, isInside, parseLineFragment, resolveUrlPath, toUrlPath } from '../src/links';

test('parseLineFragment: parses line fragments like the Markdown preview', () => {
  assert.deepEqual(parseLineFragment('#L10'), { startLine: 10 });
  assert.deepEqual(parseLineFragment('L10,5'), { startLine: 10, startColumn: 5 });
  assert.deepEqual(parseLineFragment('#L10-L20'), { startLine: 10, endLine: 20 });
  assert.deepEqual(parseLineFragment('#L10-20'), { startLine: 10, endLine: 20 });
  assert.deepEqual(parseLineFragment('#L10,5-L20,3'), { startLine: 10, startColumn: 5, endLine: 20, endColumn: 3 });
  assert.equal(parseLineFragment('#section'), undefined);
  assert.equal(parseLineFragment('#L0'), undefined);
  assert.equal(parseLineFragment(''), undefined);
  assert.equal(parseLineFragment(undefined), undefined);
});

test('resolveUrlPath: maps under the root and never leaves it', () => {
  const root = path.resolve('/srv/site');
  assert.equal(resolveUrlPath(root, '/'), root);
  assert.equal(resolveUrlPath(root, '/a/b.html'), path.join(root, 'a/b.html'));
  assert.equal(resolveUrlPath(root, '/a%20b/%E6%97%A5.html?x=1#y'), path.join(root, 'a b/日.html'));
  assert.equal(resolveUrlPath(root, '/a/../b.html'), path.join(root, 'b.html'));
  assert.equal(resolveUrlPath(root, '/../etc/passwd'), undefined);
  assert.equal(resolveUrlPath(root, '/%2e%2e/%2e%2e/etc/passwd'), undefined);
  assert.equal(resolveUrlPath(root, '/..%2f..%2fetc'), undefined);
  assert.equal(resolveUrlPath(root, '/%E0%A4%A'), undefined);
  assert.equal(resolveUrlPath(root, '/a%00b'), undefined);
  assert.equal(resolveUrlPath('/srv/site', '/../site2/x'), undefined);
});

test('toUrlPath: maps file paths to URL paths', () => {
  const root = path.resolve('/srv/site');
  assert.equal(toUrlPath(root, path.join(root, 'a b/日.html')), '/a%20b/%E6%97%A5.html');
  assert.equal(toUrlPath(root, path.join(root, 'index.html')), '/index.html');
  assert.equal(toUrlPath(root, root), '/');
});

test('isHtmlPath', () => {
  assert.ok(isHtmlPath('a.html') && isHtmlPath('A.HTM'));
  assert.ok(!isHtmlPath('a.html.md'));
});

test('isInside', () => {
  assert.ok(isInside('/srv/site', '/srv/site'));
  assert.ok(isInside('/srv/site', '/srv/site/a/b.html'));
  assert.ok(!isInside('/srv/site', '/srv/site2/a.html'));
  assert.ok(!isInside('/srv/site', '/srv/a.html'));
});

test('chooseRoot: uses the setting only for files inside it', () => {
  const ws = path.resolve('/ws');
  const file = path.join(ws, 'lp/dist/index.html');
  assert.equal(chooseRoot(file, ws, ''), ws);
  assert.equal(chooseRoot(file, ws, undefined), ws);
  assert.equal(chooseRoot(file, ws, 'lp/dist'), path.join(ws, 'lp/dist'));
  assert.equal(chooseRoot(file, ws, ' lp/dist/ '), path.join(ws, 'lp/dist'));
  assert.equal(chooseRoot(file, ws, path.join(ws, 'lp')), path.join(ws, 'lp'));
  assert.equal(chooseRoot(path.join(ws, 'other/a.html'), ws, 'lp/dist'), ws);
  assert.equal(chooseRoot('/tmp/x/a.html', undefined, 'lp'), path.resolve('/tmp/x'));
  assert.equal(chooseRoot('/tmp/x/a.html', undefined, '/tmp'), path.resolve('/tmp'));
});
