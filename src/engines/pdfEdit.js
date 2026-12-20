import { PDFDocument, StandardFonts, LineCapStyle, rgb } from 'pdf-lib';

function hexToPdfRgb(hex) {
  const cleaned = String(hex || '#18181b').replace('#', '').trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);

  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return rgb(0.09, 0.09, 0.11);

  return rgb(
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255
  );
}

function sanitizeWinAnsiText(text) {
  return String(text || '').replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, ' ');
}

function detectImageSignature(bytes) {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }
  return 'other';
}

/**
 * Mengonversi array titik ternormalisasi (0..1) menjadi SVG path string dalam satuan PDF points.
 * Di pdf-lib drawSvgPath({ x: originX, y: originY + pageH }), sumbu Y SVG mengarah ke bawah,
 * sehingga cocok 1:1 dengan koordinat layar/DOM.
 */
function buildSvgPathFromPoints(points, pageW, pageH) {
  if (!points || points.length === 0) return '';
  const fmt = (n) => Number(n).toFixed(2);
  const first = points[0];
  const x0 = first.x * pageW;
  const y0 = first.y * pageH;

  if (points.length === 1) {
    return `M ${fmt(x0)} ${fmt(y0)} L ${fmt(x0 + 0.2)} ${fmt(y0)}`;
  }

  const parts = [`M ${fmt(x0)} ${fmt(y0)}`];
  for (let i = 1; i < points.length; i += 1) {
    const pt = points[i];
    parts.push(`L ${fmt(pt.x * pageW)} ${fmt(pt.y * pageH)}`);
  }
  return parts.join(' ');
}

/**
 * Menerapkan semua anotasi per-halaman (teks, kotak/white-out, gambar/tanda tangan, coretan bebas)
 * ke file PDF menggunakan pdf-lib dengan konversi koordinat ternormalisasi (0..1) yang presisi.
 *
 * @param {Uint8Array} sourceBytes
 * @param {Record<number, Array<object>>} annotationsByPage - Map pageIndex (0-based) -> array anotasi
 * @param {(progress: { current: number, total: number, percent: number }) => void} [onProgress]
 * @returns {Promise<Uint8Array>}
 */
export async function exportEditedPdf(sourceBytes, annotationsByPage, onProgress) {
  const pdfDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: false });
  const pages = pdfDoc.getPages();

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const embeddedImages = new Map();

  const pageEntries = Object.entries(annotationsByPage || {})
    .map(([key, list]) => ({ pageIndex: Number(key), list: Array.isArray(list) ? list : [] }))
    .filter(({ pageIndex, list }) => pageIndex >= 0 && pageIndex < pages.length && list.length > 0);

  const totalWork = Math.max(pageEntries.length, 1);

  for (let idx = 0; idx < pageEntries.length; idx += 1) {
    const { pageIndex, list } = pageEntries[idx];
    const page = pages[pageIndex];

    const box = page.getCropBox() || page.getMediaBox();
    const originX = box.x || 0;
    const originY = box.y || 0;
    const pageW = box.width;
    const pageH = box.height;

    for (const obj of list) {
      if (obj.type === 'rect') {
        const w = Math.max(obj.w * pageW, 1);
        const h = Math.max(obj.h * pageH, 1);
        const x = originX + obj.x * pageW;
        const y = originY + pageH - obj.y * pageH - h;
        const color = hexToPdfRgb(obj.color || '#ffffff');
        const opacity = obj.opacity ?? 1;

        if (obj.mode === 'outline') {
          page.drawRectangle({
            x,
            y,
            width: w,
            height: h,
            borderColor: color,
            borderWidth: Math.max(Number(obj.borderWidthPt) || 2, 0.5),
            borderOpacity: opacity,
          });
        } else {
          page.drawRectangle({
            x,
            y,
            width: w,
            height: h,
            color,
            opacity,
          });
        }
      } else if (obj.type === 'image') {
        if (!obj.bytes) continue;
        const cacheKey = obj.assetId || obj.id;
        let embedded = embeddedImages.get(cacheKey);
        if (!embedded) {
          const sig = detectImageSignature(obj.bytes);
          if (sig === 'jpg') {
            embedded = await pdfDoc.embedJpg(obj.bytes);
          } else {
            embedded = await pdfDoc.embedPng(obj.bytes);
          }
          embeddedImages.set(cacheKey, embedded);
        }

        const w = Math.max(obj.w * pageW, 1);
        const h = Math.max(obj.h * pageH, 1);
        const x = originX + obj.x * pageW;
        const y = originY + pageH - obj.y * pageH - h;

        page.drawImage(embedded, {
          x,
          y,
          width: w,
          height: h,
          opacity: obj.opacity ?? 1,
        });
      } else if (obj.type === 'freehand') {
        const pathData = buildSvgPathFromPoints(obj.points, pageW, pageH);
        if (!pathData) continue;

        page.drawSvgPath(pathData, {
          x: originX,
          y: originY + pageH,
          scale: 1,
          borderColor: hexToPdfRgb(obj.color || '#18181b'),
          borderWidth: Math.max(Number(obj.strokeWidthPt) || 2.5, 0.5),
          borderLineCap: LineCapStyle.Round,
          borderOpacity: obj.opacity ?? 1,
        });
      } else if (obj.type === 'text') {
        const cleanText = sanitizeWinAnsiText(obj.text);
        if (!cleanText.trim()) continue;

        const font = obj.bold ? fontBold : fontRegular;
        const fontSize = Math.max(Number(obj.fontSizePt) || 16, 6);
        const lineHeight = fontSize * 1.25;
        const ascent = fontSize * 0.84;
        const color = hexToPdfRgb(obj.color || '#18181b');
        const lines = cleanText.split('\n');

        const x = originX + obj.x * pageW;
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
          const line = lines[lineIdx];
          if (!line) continue;
          const y = originY + pageH - (obj.y * pageH + lineIdx * lineHeight + ascent);
          page.drawText(line, {
            x,
            y,
            size: fontSize,
            font,
            color,
          });
        }
      }
    }

    if (onProgress) {
      const current = idx + 1;
      onProgress({
        current,
        total: totalWork,
        percent: Math.round((current / totalWork) * 90),
      });
    }
  }

  const outBytes = await pdfDoc.save();
  if (onProgress) {
    onProgress({ current: totalWork, total: totalWork, percent: 100 });
  }
  return outBytes;
}
