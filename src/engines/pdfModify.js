import { PDFDocument, degrees } from 'pdf-lib';

// Dimensi kertas A4 dalam PDF points (1 inch = 72 pt)
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;

const MARGIN_PT = {
  none: 0,
  small: 24,
  medium: 48,
};

/**
 * Memvalidasi bahwa byte file bisa dibaca oleh pdf-lib (tidak rusak / tidak terkunci password).
 *
 * @param {Uint8Array} bytes
 * @returns {Promise<{ pageCount: number }>}
 */
export async function inspectPdfBytes(bytes) {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: false });
  return { pageCount: doc.getPageCount() };
}

/**
 * Membangun file PDF baru dari daftar halaman yang sudah diurutkan/diputar/difilter.
 *
 * @param {Map<string, { id: string, name: string, bytes: Uint8Array }>} sourcesMap
 * @param {Array<{ sourceId: string, pageIndex: number, rotation: number }>} pageItems
 * @param {(progress: { current: number, total: number, percent: number }) => void} [onProgress]
 * @returns {Promise<Uint8Array>}
 */
export async function buildPdfFromPages(sourcesMap, pageItems, onProgress) {
  if (!pageItems.length) {
    throw new Error('Tidak ada halaman untuk diekspor.');
  }

  const outputPdf = await PDFDocument.create();
  const loadedDocs = new Map();
  const total = pageItems.length;

  for (let i = 0; i < total; i += 1) {
    const item = pageItems[i];
    const source = sourcesMap.get(item.sourceId);
    if (!source) {
      throw new Error('Sumber dokumen PDF tidak ditemukan di memori.');
    }

    let srcDoc = loadedDocs.get(item.sourceId);
    if (!srcDoc) {
      srcDoc = await PDFDocument.load(source.bytes, { ignoreEncryption: false });
      loadedDocs.set(item.sourceId, srcDoc);
    }

    const [copiedPage] = await outputPdf.copyPages(srcDoc, [item.pageIndex]);

    if (item.rotation && item.rotation % 360 !== 0) {
      const currentAngle = copiedPage.getRotation().angle || 0;
      const nextAngle = (currentAngle + item.rotation) % 360;
      copiedPage.setRotation(degrees(nextAngle));
    }

    outputPdf.addPage(copiedPage);

    if (onProgress) {
      const current = i + 1;
      onProgress({
        current,
        total,
        percent: Math.round((current / total) * 90),
      });
    }
  }

  const pdfBytes = await outputPdf.save();
  if (onProgress) {
    onProgress({ current: total, total, percent: 100 });
  }
  return pdfBytes;
}

/**
 * Mendeteksi apakah byte gambar adalah PNG atau JPEG valid dari magic bytes.
 *
 * @param {Uint8Array} bytes
 * @returns {'png'|'jpg'|'other'}
 */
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
 * Mengonversi File gambar apapun yang didukung browser (misal WebP atau PNG/JPG fallback)
 * menjadi PNG bytes via offscreen canvas lalu langsung membebaskan memori canvas.
 *
 * @param {File} file
 * @returns {Promise<Uint8Array>}
 */
async function convertImageFileToPngBytes(file) {
  const objectUrl = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');

  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Gagal membaca gambar "${file.name}".`));
      image.src = objectUrl;
    });

    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Gagal membuat konteks canvas 2D.');
    ctx.drawImage(img, 0, 0);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error(`Gagal mengonversi gambar "${file.name}".`));
        },
        'image/png'
      );
    });

    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Menggabungkan daftar file gambar menjadi satu dokumen PDF dengan pengaturan
 * ukuran kertas, orientasi, dan margin.
 *
 * @param {Array<{ file: File }>} imageItems
 * @param {object} options
 * @param {'a4'|'fit'} [options.pageSize='a4']
 * @param {'portrait'|'landscape'} [options.orientation='portrait']
 * @param {'none'|'small'|'medium'} [options.margin='small']
 * @param {(progress: { current: number, total: number, percent: number }) => void} [onProgress]
 * @returns {Promise<Uint8Array>}
 */
export async function buildPdfFromImages(
  imageItems,
  { pageSize = 'a4', orientation = 'portrait', margin = 'small' } = {},
  onProgress
) {
  if (!imageItems.length) {
    throw new Error('Tambahkan minimal 1 gambar terlebih dahulu.');
  }

  const pdfDoc = await PDFDocument.create();
  const marginPt = MARGIN_PT[margin] ?? MARGIN_PT.small;
  const total = imageItems.length;

  for (let i = 0; i < total; i += 1) {
    const { file } = imageItems[i];
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const sig = detectImageSignature(rawBytes);

    let embeddedImg;
    if (sig === 'jpg') {
      try {
        embeddedImg = await pdfDoc.embedJpg(rawBytes);
      } catch {
        const pngBytes = await convertImageFileToPngBytes(file);
        embeddedImg = await pdfDoc.embedPng(pngBytes);
      }
    } else if (sig === 'png') {
      try {
        embeddedImg = await pdfDoc.embedPng(rawBytes);
      } catch {
        const pngBytes = await convertImageFileToPngBytes(file);
        embeddedImg = await pdfDoc.embedPng(pngBytes);
      }
    } else {
      const pngBytes = await convertImageFileToPngBytes(file);
      embeddedImg = await pdfDoc.embedPng(pngBytes);
    }

    const imgW = embeddedImg.width;
    const imgH = embeddedImg.height;

    if (pageSize === 'fit') {
      // Skala pixel ke point (72/96 = 0.75) agar ukuran cetak wajar, ditambah margin
      const drawW = imgW * 0.75;
      const drawH = imgH * 0.75;
      const pageW = drawW + marginPt * 2;
      const pageH = drawH + marginPt * 2;
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embeddedImg, {
        x: marginPt,
        y: marginPt,
        width: drawW,
        height: drawH,
      });
    } else {
      const pageW = orientation === 'landscape' ? A4_HEIGHT : A4_WIDTH;
      const pageH = orientation === 'landscape' ? A4_WIDTH : A4_HEIGHT;
      const availW = Math.max(pageW - marginPt * 2, 10);
      const availH = Math.max(pageH - marginPt * 2, 10);

      const ratio = Math.min(availW / imgW, availH / imgH);
      const drawW = imgW * ratio;
      const drawH = imgH * ratio;
      const x = (pageW - drawW) / 2;
      const y = (pageH - drawH) / 2;

      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embeddedImg, {
        x,
        y,
        width: drawW,
        height: drawH,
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

  const pdfBytes = await pdfDoc.save();
  if (onProgress) {
    onProgress({ current: total, total, percent: 100 });
  }
  return pdfBytes;
}

/**
 * Memicu unduhan file di browser dan membersihkan Object URL secara otomatis.
 *
 * @param {Uint8Array | Blob} data
 * @param {string} filename
 * @param {string} [mimeType='application/pdf']
 */
export function triggerDownload(data, filename, mimeType = 'application/pdf') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();

  // Revoke Object URL setelah browser memulai unduhan
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10000);
}

/**
 * Membuat stempel waktu ringkas untuk nama file hasil export.
 */
export function buildExportFilename(prefix = 'pede-ef', ext = 'pdf') {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}`;
  return `${prefix}-${stamp}.${ext}`;
}
