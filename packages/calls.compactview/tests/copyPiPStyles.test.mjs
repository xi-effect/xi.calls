import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyPiPStyles } from '../src/hooks/copyPiPStyles.ts';

test('PiP получает @font-face через CSS без повторной регистрации в FontFaceSet', () => {
  const cssText = '@font-face { font-family: Demo; src: url(/demo.woff2); }';
  const source = {
    styleSheets: [{ cssRules: [{ cssText }, { cssText: 'body{color:red}' }] }],
    fonts: [{ family: 'Demo' }],
  };
  const nodes = [];
  let adds = 0;
  copyPiPStyles(source, {
    createElement: (tag) => ({ tag }),
    head: { appendChild: (node) => nodes.push(node) },
    fonts: {
      add() {
        adds++;
        throw new DOMException('CSS font', 'InvalidModificationError');
      },
    },
  });
  assert.equal(adds, 0);
  assert.deepEqual(nodes, [{ tag: 'style', textContent: cssText + 'body{color:red}' }]);
});

test('недоступная таблица стилей переносится ссылкой и не блокирует остальные', () => {
  const blocked = {
    get cssRules() {
      throw new DOMException('Cross-origin', 'SecurityError');
    },
    href: 'https://example.org/font.css',
    media: { mediaText: 'screen' },
  };
  const nodes = [];
  copyPiPStyles(
    { styleSheets: [blocked, { cssRules: [{ cssText: 'body{}' }] }] },
    {
      createElement: (tag) => ({ tag }),
      head: { appendChild: (node) => nodes.push(node) },
    },
  );
  assert.deepEqual(nodes, [
    { tag: 'link', href: blocked.href, type: 'text/css', rel: 'stylesheet', media: 'screen' },
    { tag: 'style', textContent: 'body{}' },
  ]);
});
