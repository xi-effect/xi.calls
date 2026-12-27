import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voiceChunk, voiceCache } from '../voiceCache.ts';

test('выделяет только процессор голоса, включая pnpm и Windows', () => {
  for (const dir of [
    '/app/node_modules/',
    '/app/node_modules/.pnpm/pkg/node_modules/',
    'C:\\app\\node_modules\\',
  ]) {
    assert.equal(voiceChunk(dir + '@libreaudio/la-call/dist/index.js'), 'voice-processor');
    assert.equal(voiceChunk(dir + '@libreaudio/la-call-other/dist/index.js'), undefined);
    assert.equal(voiceChunk(dir + 'livekit-client/dist/index.js'), undefined);
  }
});

test('кэширует только успешные ответы для версионированного чанка при его использовании', () => {
  const [route] = voiceCache.runtimeCaching;
  assert.equal(route.handler, 'CacheFirst');
  assert.equal(route.urlPattern.test('https://localhost/assets/voice-processor-a9_b-x.js'), true);
  for (const name of [
    'index-123.js',
    'voice-processor-123.js.map',
    'voice-processor.js',
    'voice-processor-123.css',
  ]) {
    assert.equal(route.urlPattern.test('https://localhost/assets/' + name), false);
  }
  assert.deepEqual(route.options.cacheableResponse.statuses, [200]);
  assert.equal(route.options.expiration.maxEntries, 1);
});
