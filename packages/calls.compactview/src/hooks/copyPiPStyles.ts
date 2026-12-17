// @font-face переносится вместе с CSS. Браузер запрещает добавлять такие
// FontFace в другой документ через FontFaceSet.add.
export function copyPiPStyles(source: Document, target: Document) {
  [...source.styleSheets].forEach((styleSheet) => {
    try {
      const cssRules = [...styleSheet.cssRules].map((rule) => rule.cssText).join('');
      const style = target.createElement('style');
      style.textContent = cssRules;
      target.head.appendChild(style);
    } catch {
      if (styleSheet.href) {
        const link = target.createElement('link');
        link.rel = 'stylesheet';
        link.type = styleSheet.type || 'text/css';
        link.media = styleSheet.media.mediaText;
        link.href = styleSheet.href;
        target.head.appendChild(link);
      }
    }
  });
}
