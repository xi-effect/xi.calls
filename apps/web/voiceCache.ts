// Модуль содержит WASM и загружается динамически при включении улучшения голоса.
// Не скачиваем его всем пользователям при установке service worker.
export function voiceChunk(id: string) {
  if (id.replaceAll('\\', '/').includes('/node_modules/@libreaudio/la-call/')) {
    return 'voice-processor';
  }
}

export const voiceCache = {
  globIgnores: ['**/node_modules/**', 'assets/voice-processor-*.js'],
  runtimeCaching: [
    {
      urlPattern: /\/assets\/voice-processor-[\w-]+\.js$/,
      handler: 'CacheFirst' as const,
      options: {
        cacheName: 'xi-calls-voice-processor',
        cacheableResponse: { statuses: [200] },
        expiration: { maxEntries: 1 },
      },
    },
  ],
};
