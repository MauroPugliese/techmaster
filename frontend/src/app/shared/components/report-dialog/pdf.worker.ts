/// <reference lib="webworker" />
// Reads the PDF outside the page, so the dialog stays quick. Bundled here because the
// security policy accepts only scripts of the application itself.
import 'pdfjs-dist/build/pdf.worker.min.mjs';
