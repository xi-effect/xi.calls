export function supportsLessonRecording(hosted: boolean, desktopLayout: boolean): boolean {
  // Electron управляет захватом через собственный API даже в узком окне конференции.
  const shell = window as Window & { sovliumDesktop?: { recording?: unknown } };
  if (hosted && shell.sovliumDesktop?.recording) return true;
  return (
    desktopLayout &&
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function'
  );
}
