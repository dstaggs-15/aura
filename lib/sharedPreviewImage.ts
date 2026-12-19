import sharp from 'sharp'

export const PHOTO_PREVIEW_SIZE = 1000
const MAX_IMAGE_BYTES = 16 * 1024 * 1024
const MAX_PIXELS = 30_000_000
const allowedTypes = new Set(['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heif','image/heic','image/tiff'])

// The caller has already restricted the URL to this project's public posts bucket.
export async function downloadPreviewPhoto(url: string): Promise<Buffer> {
  const response = await fetch(url,{
    cache:'no-store', redirect:'error', signal:AbortSignal.timeout(9000),
  })
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  const length = Number(response.headers.get('content-length') || 0)
  if (!response.ok || !response.body || !allowedTypes.has(type) || length > MAX_IMAGE_BYTES) {
    await response.body?.cancel()
    throw new Error('Unsupported preview photo')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_IMAGE_BYTES) throw new Error('Preview photo is too large')
      chunks.push(value)
    }
    return Buffer.concat(chunks,total)
  } finally {
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
}

// Normalize orientation and colour, then keep the entire photo centered on
// a square, photo-derived background. Every client gets a standard JPEG.
export async function makePhotoPreview(source: Buffer): Promise<Buffer> {
  const size = PHOTO_PREVIEW_SIZE
  const {data: foreground, info} = await sharp(source,{limitInputPixels:MAX_PIXELS,failOn:'warning'})
    .autoOrient()
    .resize(size,size,{fit:'inside'})
    .flatten({background:'#171717'})
    .toColourspace('srgb')
    .png()
    .toBuffer({resolveWithObject:true})
  const output = {quality:86,progressive:false,chromaSubsampling:'4:2:0'}
  if (info.width === size && info.height === size) return sharp(foreground).jpeg(output).toBuffer()
  const backdrop = await sharp(foreground)
    .resize(size,size,{fit:'cover',position:'centre'})
    .blur(26)
    .modulate({brightness:0.76})
    .png()
    .toBuffer()
  return sharp(backdrop)
    .composite([{input:foreground,gravity:'centre'}])
    .jpeg(output)
    .toBuffer()
}
