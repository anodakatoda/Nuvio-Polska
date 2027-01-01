const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const manifest = require('../manifest.json');

test('manifest wskazuje osobne pliki i zachowuje kontrakt hosta Nuvio', () => {
  const paths = new Set();
  for (const entry of manifest.scrapers) {
    assert.match(entry.filename, /^providers\/[\w-]+\.js$/);
    assert.ok(!paths.has(entry.filename));
    paths.add(entry.filename);
    assert.match(entry.version, /^\d+\.\d+\.\d+$/);
    assert.ok(entry.formats.includes('m3u8'));
    for (const kind of ['movie', 'tv']) assert.ok(entry.supportedTypes.includes(kind));
    const code = fs.readFileSync(path.join(__dirname, '..', entry.filename), 'utf8');
    const scope = {module: {exports: {}}};
    vm.runInNewContext(code, scope, {timeout: 1000});
    const api = scope.module.exports;
    assert.equal(typeof api.getStreams, 'function');
    if (entry.hasSettings) assert.equal(typeof api.onSettings, 'function');
    if (entry.id === 'tvp-vod-pl') assert.equal(scope.SCRAPER_VERSION, entry.version);
  }
  assert.equal(paths.size, 2);
});
