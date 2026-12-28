/**
 * Compress an uploaded image in-browser before it is sent to any backend.
 * Output is always <= 100 KB or the function rejects with an actionable error.
 */
const MAX_BYTES = 100 * 1024;
const MAX_DIMENSION = 2200;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('The selected image could not be read.')); };
    image.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image compression failed.')), 'image/webp', quality);
  });
}

export async function compressImageUnder100KB(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) throw new Error('Please select an image file.');
  if (file.type === 'image/svg+xml') throw new Error('SVG uploads are not accepted. Export the image as PNG, JPEG or WebP.');
  const image = await loadImage(file);
  let scale = Math.min(1, MAX_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight));
  for (let dimensionAttempt = 0; dimensionAttempt < 7; dimensionAttempt += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser cannot process this image.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.84, 0.74, 0.64, 0.54, 0.44, 0.34, 0.26]) {
      const blob = await canvasBlob(canvas, quality);
      if (blob.size <= MAX_BYTES) {
        const base = file.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]/gi, '-').toLowerCase() || 'image';
        return new File([blob], `${base}.webp`, { type: 'image/webp', lastModified: Date.now() });
      }
    }
    scale *= 0.78;
  }
  throw new Error('This image cannot be compressed below 100 KB. Please choose a simpler or smaller image.');
}
