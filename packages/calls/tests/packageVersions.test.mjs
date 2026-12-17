import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('каждая внутренняя зависимость calls требует текущий релиз и ссылается на него в lockfile', () => {
  const root = new URL('../../../', import.meta.url);
  const read = (file) => readFileSync(new URL(file, root), 'utf8');
  const manifests = new Map();
  for (const dir of readdirSync(new URL('packages/', root))) {
    if (!/^calls(\.|$)/.test(dir)) continue;
    const manifest = JSON.parse(read('packages/' + dir + '/package.json'));
    manifests.set(manifest.name, { ...manifest, dir });
  }
  const lock = read('pnpm-lock.yaml');
  const version = manifests.get('@xipkg/calls').version;
  for (const pkg of manifests.values()) {
    assert.equal(pkg.version, version, pkg.name);
    const importer = lock.split('  packages/' + pkg.dir + ':\n')[1]?.split('\n  packages/')[0];
    assert.ok(importer, pkg.name);
    for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
      if (!name.startsWith('@xipkg/calls-')) continue;
      const dep = manifests.get(name);
      assert.ok(dep, name);
      assert.equal(range, '^' + dep.version, pkg.name + ' → ' + name);
      assert.ok(
        importer.includes(
          "'" +
            name +
            "':\n        specifier: " +
            range +
            '\n        version: link:../' +
            dep.dir +
            '\n',
        ),
        pkg.name + ' → ' + name,
      );
    }
  }
});
