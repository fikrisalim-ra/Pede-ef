import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

/**
 * Mengonversi kode warna hex (#rrggbb) menjadi objek rgb() milik pdf-lib (0..1).
 *
 * @param {string} hex
 */
function hexToPdfRgb(hex) {
  const cleaned = String(hex || '#e11d48').replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);

  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return rgb(0.88, 0.11, 0.28);

  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return rgb(r, g, b);
}

/**
 * Menjaga agar karakter teks kompatibel dengan WinAnsi StandardFonts di pdf-lib.
 *
 * @param {string} text
 */
function sanitizeWinAnsiText(text) {
  return String(text || '').replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

/**
 * Menerapkan Watermark teks dan/atau Nomor Halaman ke seluruh halaman PDF.
 *
 * @param {Uint8Array} sourceBytes
 * @param {object} config
 * @param {object} [config.watermark]
 * @param {boolean} [config.watermark.enabled]
 * @param {string} [config.watermark.text]
 * @param {number} [config.watermark.opacity] - 0.05..1
 * @param {number} [config.watermark.fontSize] - pt
 * @param {number} [config.watermark.angle] - sudut CSS (-90..90; negatif = miring naik kanan)
 * @param {string} [config.watermark.color] - hex (#rrggbb)
 * @param {object} [config.pageNumbers]
 * @param {boolean} [config.pageNumbers.enabled]
 * @param {'left'|'center'|'right'} [config.pageNumbers.position]
 * @param {'n'|'n_of_total'} [config.pageNumbers.format]
 * @param {number} [config.pageNumbers.fontSize]
 * @param {(progress: { current: number, total: number, percent: number }) => void} [onProgress]
 * @returns {Promise<Uint8Array>}
 */
export async function applyQuickStamp(sourceBytes, config, onProgress) {
  const wm = config?.watermark || {};
  const pn = config?.pageNumbers || {};

  const hasWatermark = Boolean(wm.enabled && String(wm.text || '').trim().length > 0);
  const hasPageNumbers = Boolean(pn.enabled);

  if (!hasWatermark && !hasPageNumbers) {
    throw new Error('Aktifkan minimal Watermark atau Nomor Halaman sebelum export.');
  }

  const pdfDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: false });
  const wmFont = hasWatermark ? await pdfDoc.embedFont(StandardFonts.HelveticaBold) : null;
  const pnFont = hasPageNumbers ? await pdfDoc.embedFont(StandardFonts.Helvetica) : null;

  const pages = pdfDoc.getPages();
  const total = pages.length;

  const wmText = hasWatermark ? sanitizeWinAnsiText(wm.text.trim()) : '';
  const wmOpacity = Math.min(Math.max(Number(wm.opacity ?? 0.25), 0.05), 1);
  const wmFontSize = Math.min(Math.max(Number(wm.fontSize ?? 52), 12), 160);
  // CSS rotate(deg) searah jarum jam (CW), sedangkan pdf-lib degrees() berlawanan jarum jam (CCW)
  const cssAngle = Number(wm.angle ?? -45);
  const pdfAngle = -cssAngle;
  const rad = (pdfAngle * Math.PI) / 180;
  const wmColor = hexToPdfRgb(wm.color || '#e11d48');

  const pnPos = pn.position || 'center';
  const pnFormat = pn.format || 'n_of_total';
  const pnFontSize = Math.min(Math.max(Number(pn.fontSize ?? 11), 8), 24);
  const pnColor = rgb(0.26, 0.26, 0.3);

  for (let i = 0; i < total; i += 1) {
    const page = pages[i];
    const { width, height } = page.getSize();

    if (hasWatermark && wmFont && wmText) {
      // Skala proporsional bila ukuran halaman jauh berbeda dari A4 agar seimbang dengan preview
      const textWidth = wmFont.widthOfTextAtSize(wmText, wmFontSize);
      const textHeight = wmFont.heightAtSize(wmFontSize, { descender: false });

      const cx = width / 2;
      const cy = height / 2;

      // Hitung titik awal baseline agar pusat bounding box teks tepat di (cx, cy) setelah rotasi
      const x = cx - (textWidth / 2) * Math.cos(rad) + (textHeight / 2) * Math.sin(rad);
      const y = cy - (textWidth / 2) * Math.sin(rad) - (textHeight / 2) * Math.cos(rad);

      page.drawText(wmText, {
        x,
        y,
        size: wmFontSize,
        font: wmFont,
        color: wmColor,
        opacity: wmOpacity,
        rotate: degrees(pdfAngle),
      });
    }

    if (hasPageNumbers && pnFont) {
      const label = pnFormat === 'n_of_total' ? `${i + 1} / ${total}` : `${i + 1}`;
      const labelWidth = pnFont.widthOfTextAtSize(label, pnFontSize);
      const marginX = 32;
      const marginY = 22;

      let x = (width - labelWidth) / 2;
      if (pnPos === 'left') {
        x = marginX;
      } else if (pnPos === 'right') {
        x = Math.max(marginX, width - marginX - labelWidth);
      }

      page.drawText(label, {
        x,
        y: marginY,
        size: pnFontSize,
        font: pnFont,
        color: pnColor,
        opacity: 0.9,
      });
    }

    if (onProgress) {
      const current = i + 1;
      onProgress({
        current,
        total,
        percent: Math.round((current / total) * 90),
      });
    }
  }

  const outBytes = await pdfDoc.save();
  if (onProgress) {
    onProgress({ current: total, total, percent: 100 });
  }
  return outBytes;
}
