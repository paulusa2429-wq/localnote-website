/* Reads the text of a PDF in this browser tab, with Mozilla's PDF.js
   (Apache 2.0, assets/pdfjs/LICENSE), served from this site. Loaded only
   when someone picks a PDF. Nothing is uploaded. A scanned PDF has no text
   layer, so it resolves to null and the page asks for a paste. */
(function () {
  var lib = null;
  var base = document.currentScript && document.currentScript.src ? document.currentScript.src : location.href;
  function load() {
    if (!lib) lib = import(new URL('pdfjs/pdf.min.mjs', base).href).then(function (m) {
      m.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.min.mjs', base).href;
      return m;
    });
    return lib;
  }
  window.proofaroReadPdf = function (bytes) {
    return load().then(function (pdfjs) {
      return pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
    }).then(function (doc) {
      var pages = [];
      for (var i = 1; i <= Math.min(doc.numPages, 60); i++) pages.push(i);
      return pages.reduce(function (acc, n) {
        return acc.then(function (out) {
          return doc.getPage(n).then(function (p) { return p.getTextContent(); }).then(function (tc) {
            var s = '';
            tc.items.forEach(function (it) { if (typeof it.str === 'string') s += it.str + (it.hasEOL ? '\n' : ''); });
            out.push(s);
            return out;
          });
        });
      }, Promise.resolve([])).then(function (out) {
        doc.destroy();
        var text = out.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        return text || null;
      });
    });
  };
})();
