import { supabase } from '../../lib/supabase'
import { COVER_HEIGHT, COVER_WIDTH, MAX_COVER_BYTES } from './checks'

const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp']

export const IMAGE_FALLBACK = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#01030a"/><stop offset="1" stop-color="#0b1d36"/></linearGradient></defs><rect width="1200" height="630" fill="url(#g)"/><circle cx="980" cy="180" r="180" fill="#38bdf8" opacity=".12"/><text x="80" y="330" fill="#9db6d4" font-family="Arial" font-size="30" letter-spacing="4">KAMALDEEP SHEOKAND</text><text x="80" y="400" fill="#fff" font-family="Arial" font-size="56" font-weight="700">Blog cover</text></svg>`)}`

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('That image could not be loaded'))
    image.src = src
  })
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Your browser could not compress this image'))
    }, type, quality)
  })
}

export async function processCoverImage(file) {
  if (!file) throw new Error('Choose an image first')
  if (!ACCEPTED.includes(file.type)) throw new Error('Use a JPG, PNG or WEBP image')
  if (file.size > 25 * 1024 * 1024) throw new Error('Source image must be smaller than 25 MB')

  const objectUrl = URL.createObjectURL(file)
  let image
  try {
    image = await loadImage(objectUrl)
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }

  const canvas = document.createElement('canvas')
  canvas.width = COVER_WIDTH
  canvas.height = COVER_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Your browser could not prepare the cover image')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'

  // Center-crop to the exact 1200 x 630 social cover ratio.
  const scale = Math.max(COVER_WIDTH / image.naturalWidth, COVER_HEIGHT / image.naturalHeight)
  const sourceWidth = COVER_WIDTH / scale
  const sourceHeight = COVER_HEIGHT / scale
  const sourceX = (image.naturalWidth - sourceWidth) / 2
  const sourceY = (image.naturalHeight - sourceHeight) / 2
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, COVER_WIDTH, COVER_HEIGHT)

  const types = ['image/webp', 'image/jpeg']
  for (const type of types) {
    for (let quality = 0.92; quality >= 0.5; quality -= 0.07) {
      const blob = await canvasToBlob(canvas, type, quality)
      if (blob.size <= MAX_COVER_BYTES) {
        return {
          blob,
          // Some browsers silently fall back to PNG when WebP encoding is unavailable.
          type: blob.type || type,
          width: COVER_WIDTH,
          height: COVER_HEIGHT,
          size: blob.size,
        }
      }
    }
  }

  throw new Error('Could not compress the cover under 300 KB. Try a simpler image.')
}

export async function uploadCover(processed) {
  if (!processed?.blob) throw new Error('Nothing to upload')
  const extension = processed.type === 'image/webp'
    ? 'webp'
    : processed.type === 'image/png'
      ? 'png'
      : 'jpg'
  const path = `blog-covers/${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${extension}`
  const { error } = await supabase.storage.from('media').upload(path, processed.blob, {
    contentType: processed.type,
    cacheControl: '31536000',
    upsert: false,
  })
  if (error) throw error
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl
}

function absoluteUrl(raw) {
  const value = String(raw || '').trim()
  if (!value) return ''
  try {
    const url = new URL(value, window.location.origin)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
  } catch { /* invalid below */ }
  return ''
}

async function contentLength(url) {
  try {
    const response = await fetch(url, { method: 'HEAD', mode: 'cors' })
    if (!response.ok) return null
    const raw = response.headers.get('content-length')
    const size = Number(raw)
    return Number.isFinite(size) && size > 0 ? size : null
  } catch {
    return null
  }
}

export async function validateCoverUrl(raw) {
  const url = absoluteUrl(raw)
  if (!url) {
    return { status: 'error', message: 'Use a valid http(s) image URL or upload a file' }
  }

  let image
  try {
    image = await loadImage(url)
  } catch {
    return { status: 'error', message: 'Image link is broken or blocked. Use Upload instead.' }
  }

  const width = image.naturalWidth
  const height = image.naturalHeight
  const ratio = height ? width / height : 0
  const targetRatio = COVER_WIDTH / COVER_HEIGHT
  const dimensionsOk = width >= COVER_WIDTH && height >= COVER_HEIGHT && Math.abs(ratio - targetRatio) / targetRatio <= 0.03
  const size = await contentLength(url)
  const sizeOk = size === null ? true : size <= MAX_COVER_BYTES

  if (!dimensionsOk) {
    return {
      status: 'error',
      width,
      height,
      size,
      dimensionsOk,
      sizeOk,
      message: `${width}×${height}px. Use 1200×630 (or larger at the same ratio).`,
    }
  }
  if (!sizeOk) {
    return {
      status: 'error',
      width,
      height,
      size,
      dimensionsOk,
      sizeOk,
      message: `Image is ${Math.round(size / 1024)} KB. Keep it under 300 KB.`,
    }
  }

  return {
    status: 'ok',
    width,
    height,
    size,
    dimensionsOk,
    sizeOk,
    message: `${width}×${height}px${size ? ` · ${Math.round(size / 1024)} KB` : ' · size not reported by the host'}`,
  }
}

export { COVER_WIDTH, COVER_HEIGHT, MAX_COVER_BYTES }
