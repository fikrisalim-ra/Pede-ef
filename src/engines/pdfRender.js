import * as pdfjsLib from 'pdfjs-dist';

// Konfigurasi worker PDF.js yang aman untuk Vite dev & production build di subpath (GitHub Pages)
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

/**
 * Memuat dokumen PDF ke PDF.js menggunakan salinan buffer agar buffer asli
 * untuk pdf-lib tidak ikut ter-detach oleh Web Worker.
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<import('pdfjs-dist').PDFDocumentProxy>}
 */
export async function loadPdfForRender(bytes) {
  const dataCopy = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    isEvalSupported: false,
  });
  return loadingTask.promise;
}

/**
 * Merender satu halaman PDF menjadi gambar thumbnail (Object URL) lalu segera
 * membebaskan memori canvas.
 *
 * @param {import('pdfjs-dist').PDFDocumentProxy} pdfDoc
 * @param {number} pageNumber - 1-indexed
 * @param {number} [targetWidth=340]
 * @returns {Promise<{ thumbUrl: string, width: number, height: number }>}
 */
export async function renderPageThumbnail(pdfDoc, pageNumber, targetWidth = 340) {
  const page = await pdfDoc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });

  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const rawScale = (targetWidth * dpr) / Math.max(baseViewport.width, 1);
  const scale = Math.min(Math.max(rawScale, 0.25), 1.6);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
    throw new Error('Gagal membuat konteks canvas 2D.');
  }

  // Isi latar putih agar PDF transparan tetap jelas di Dark Mode
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  try {
    await page.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Gagal mengonversi thumbnail halaman ke gambar.'));
        },
        'image/jpeg',
        0.84
      );
    });

    const thumbUrl = URL.createObjectURL(blob);
    return {
      thumbUrl,
      width: baseViewport.width,
      height: baseViewport.height,
    };
  } finally {
    // Pastikan memori canvas & halaman segera dibebaskan
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }
}

/**
 * Merender satu halaman PDF menjadi Blob gambar JPG atau PNG sesuai skala pilihan
 * untuk fitur PDF ke Gambar.
 *
 * @param {import('pdfjs-dist').PDFDocumentProxy} pdfDoc
 * @param {number} pageNumber - 1-indexed
 * @param {object} [options]
 * @param {'jpg'|'png'} [options.format='jpg']
 * @param {number} [options.scale=1.5]
 * @param {number} [options.jpegQuality=0.92]
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function renderPageToImageBlob(
  pdfDoc,
  pageNumber,
  { format = 'jpg', scale = 1.5, jpegQuality = 0.92 } = {}
) {
  const page = await pdfDoc.getPage(pageNumber);
  const safeScale = Math.min(Math.max(Number(scale) || 1, 0.5), 3);
  const viewport = page.getViewport({ scale: safeScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  const isPng = format === 'png';
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
    throw new Error('Gagal membuat konteks canvas 2D.');
  }

  // Isi latar putih supaya teks/elemen PDF selalu tajam & tidak transparan gelap
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  try {
    await page.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    const mimeType = isPng ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Gagal merender halaman PDF ke gambar.'));
        },
        mimeType,
        isPng ? undefined : jpegQuality
      );
    });

    return {
      blob,
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }
}

/**
 * Menghancurkan instance PDFDocumentProxy secara aman untuk melepas memori worker.
 *
 * @param {import('pdfjs-dist').PDFDocumentProxy | null | undefined} pdfDoc
 */
export async function destroyPdfDocument(pdfDoc) {
  if (!pdfDoc) return;
  try {
    await pdfDoc.destroy();
  } catch {
    // Abaikan error saat cleanup
  }
}
