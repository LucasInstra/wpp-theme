// The clipboard only takes PNG in Chromium; sticker media arrives as WebP.
// Drawing through an <img> also covers SVG-based stickers that
// createImageBitmap refuses to decode.
export async function toPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not decode the sticker'))
      image.src = url
    })
    const width = image.naturalWidth || image.width || 512
    const height = image.naturalHeight || image.height || 512
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    context.drawImage(image, 0, 0, width, height)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((png) => {
        if (png) resolve(png)
        else reject(new Error('Could not encode the sticker'))
      }, 'image/png')
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}
