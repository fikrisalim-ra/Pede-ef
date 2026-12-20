import { PDFDocument } from 'pdf-lib';
import { loadPdfForRender, destroyPdfDocument } from './pdfRender.js';

export const COMPRESS_PRESETS = {
  light: {
    id: 'light',
    label: 'Ringan (Kualitas Tinggi)',
    desc: 'Cocok untuk teks & gambar detail',
    scale: 1.5,
    quality: 0.85,
  },
  balanced: {
    id: 'balanced',
    label: 'Seimbang (Direkomendasikan)',
    desc: 'Hemat ukuran drastis, teks tetap terbaca jelas',
    scale: 1.2,
    quality: 0.65,
  },
  extreme: {
    id: 'extreme',
    label: 'Ekstrem (Ukuran Terkecil)',
    desc: 'Cocok untuk syarat upload maks. 1–2 MB',
    scale: 1.0,
    quality: 0.45,
  },
};

/**
 * Mengompresi PDF 100% di browser dengan me-render ulang tiap halaman via pdfjs-dist
 * ke JPEG offscreen canvas lalu menyusunnya kembali dengan pdf-lib sesuai ukuran halaman asli.
 *
 * @param {Uint8Array} sourceBytes
 * @param {object} [options]
 * @param {number} [options.scale=1.2]
 * @param {number} [options.quality=0.65]
 * @param {(progress: { current: number, total: number, percent: number }) => void} [onProgress]
 * @returns {Promise<{ bytes: Uint8Array, pageCount: number, originalSize: number, compressedSize: number }>}
 */
export async function compressPdfBytes(
  sourceBytes,
  { scale = 1.2, quality = 0.65 } = {},
  onProgress
) {
  const safeScale = Math.min(Math.max(Number(scale) || 1.2, 0.5), 2.5);
  const safeQuality = Math.min(Math.max(Number(quality) || 0.65, 0.2), 0.98);

  const pdfDoc = await loadPdfForRender(sourceBytes);
  const outputPdf = await PDFDocument.create();
  const total = pdfDoc.numPages;

  try {
    for (let pageNum = 1; pageNum <= total; pageNum += 1) {
      if (onProgress) {
        onProgress({
          current: pageNum,
          total,
          percent: Math.round(((pageNum - 1) / total) * 88) + 4,
        });
      }

      const page = await pdfDoc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const origW = baseViewport.width;
      const origH = baseViewport.height;

      // Batasi sisi canvas maks 3200px agar aman di RAM browser untuk halaman raksasa
      const maxDim = Math.max(origW, origH, 1);
      const effectiveScale = Math.min(safeScale, 3200 / maxDim);
      const renderViewport = page.getViewport({ scale: effectiveScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(renderViewport.width));
      canvas.height = Math.max(1, Math.floor(renderViewport.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
        throw new Error('Gagal membuat konteks canvas 2D.');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      let jpegBytes;
      try {
        await page.render({
          canvasContext: ctx,
          viewport: renderViewport,
        }).promise;

        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            (res) => {
              if (res) resolve(res);
              else reject(new Error(`Gagal mengompresi halaman ${pageNum}.`));
            },
            'image/jpeg',
            safeQuality
          );
        });

        jpegBytes = new Uint8Array(await blob.arrayBuffer());
      } finally {
        // Bebaskan memori canvas & halaman segera setiap iterasi
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }

      const embeddedJpg = await outputPdf.embedJpg(jpegBytes);
      const newPage = outputPdf.addPage([origW, origH]);
      newPage.drawImage(embeddedJpg, {
        x: 0,
        y: 0,
        width: origW,
        height: origH,
      });
    }

    if (onProgress) {
      onProgress({ current: total, total, percent: 94 });
    }

    const compressedBytes = await outputPdf.save({ useObjectStreams: true });

    if (onProgress) {
      onProgress({ current: total, total, percent: 100 });
    }

    return {
      bytes: compressedBytes,
      pageCount: total,
      originalSize: sourceBytes.byteLength,
      compressedSize: compressedBytes.byteLength,
    };
  } finally {
    await destroyPdfDocument(pdfDoc);
  }
}
