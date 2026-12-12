// Pure-TypeScript Animated WebP muxer (RIFF / VP8X / ANIM / ANMF).
// Takes single-frame WebP blobs produced by `canvas.toBlob('image/webp', q)`
// and wraps their VP8 / VP8L / ALPH chunks into a spec-compliant animated WebP
// suitable for WhatsApp animated stickers (512x512, <= 500 KB).

export type WebpFrameInput = {
  data: Uint8Array
  durationMs: number
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  )
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  )
}

function writeFourCC(out: Uint8Array, offset: number, fourCC: string) {
  out[offset] = fourCC.charCodeAt(0)
  out[offset + 1] = fourCC.charCodeAt(1)
  out[offset + 2] = fourCC.charCodeAt(2)
  out[offset + 3] = fourCC.charCodeAt(3)
}

function writeU32LE(out: Uint8Array, offset: number, value: number) {
  out[offset] = value & 0xff
  out[offset + 1] = (value >>> 8) & 0xff
  out[offset + 2] = (value >>> 16) & 0xff
  out[offset + 3] = (value >>> 24) & 0xff
}

function writeU24LE(out: Uint8Array, offset: number, value: number) {
  out[offset] = value & 0xff
  out[offset + 1] = (value >>> 8) & 0xff
  out[offset + 2] = (value >>> 16) & 0xff
}

function writeU16LE(out: Uint8Array, offset: number, value: number) {
  out[offset] = value & 0xff
  out[offset + 1] = (value >>> 8) & 0xff
}

type RawChunk = {
  fourCC: string
  payload: Uint8Array
}

function extractFrameChunks(webp: Uint8Array): { chunks: RawChunk[]; hasAlpha: boolean } {
  if (
    webp.length < 12 ||
    readFourCC(webp, 0) !== 'RIFF' ||
    readFourCC(webp, 8) !== 'WEBP'
  ) {
    throw new Error('Invalid WebP frame')
  }
  const chunks: RawChunk[] = []
  let hasAlpha = false
  let offset = 12
  while (offset + 8 <= webp.length) {
    const fourCC = readFourCC(webp, offset)
    const size = readU32LE(webp, offset + 4)
    const payloadStart = offset + 8
    const payloadEnd = Math.min(webp.length, payloadStart + size)
    if (fourCC === 'ALPH') {
      hasAlpha = true
      chunks.push({ fourCC, payload: webp.subarray(payloadStart, payloadEnd) })
    } else if (fourCC === 'VP8 ' || fourCC === 'VP8L') {
      if (fourCC === 'VP8L') hasAlpha = true
      chunks.push({ fourCC, payload: webp.subarray(payloadStart, payloadEnd) })
    }
    offset = payloadStart + size + (size & 1)
  }
  if (chunks.length === 0) throw new Error('WebP frame missing bitstream chunk')
  return { chunks, hasAlpha }
}

function makeChunk(fourCC: string, payload: Uint8Array): Uint8Array {
  const padded = payload.length + (payload.length & 1)
  const out = new Uint8Array(8 + padded)
  writeFourCC(out, 0, fourCC)
  writeU32LE(out, 4, payload.length)
  out.set(payload, 8)
  return out
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

export function muxAnimatedWebp(
  frames: WebpFrameInput[],
  width: number,
  height: number,
  loopCount = 0,
): Blob {
  if (frames.length === 0) throw new Error('No frames to encode')
  const parsed = frames.map((frame) => ({
    ...extractFrameChunks(frame.data),
    durationMs: Math.max(20, Math.round(frame.durationMs)),
  }))
  const anyAlpha = parsed.some((item) => item.hasAlpha)

  // VP8X chunk (10 bytes): flags + 3 reserved + width-1 (24b) + height-1 (24b)
  const vp8xPayload = new Uint8Array(10)
  vp8xPayload[0] = 0x02 | (anyAlpha ? 0x10 : 0x00) // Animation + optional Alpha
  writeU24LE(vp8xPayload, 4, Math.max(0, width - 1))
  writeU24LE(vp8xPayload, 7, Math.max(0, height - 1))
  const vp8xChunk = makeChunk('VP8X', vp8xPayload)

  // ANIM chunk (6 bytes): background BGRA (transparent) + loop count (0 = infinite)
  const animPayload = new Uint8Array(6)
  writeU32LE(animPayload, 0, 0x00000000)
  writeU16LE(animPayload, 4, loopCount)
  const animChunk = makeChunk('ANIM', animPayload)

  // ANMF chunks
  const anmfChunks: Uint8Array[] = parsed.map((frame) => {
    const frameSubChunks = frame.chunks.map((c) => makeChunk(c.fourCC, c.payload))
    const subBytes = concatBytes(frameSubChunks)
    const anmfPayload = new Uint8Array(16 + subBytes.length)
    writeU24LE(anmfPayload, 0, 0) // frame X / 2
    writeU24LE(anmfPayload, 3, 0) // frame Y / 2
    writeU24LE(anmfPayload, 6, Math.max(0, width - 1))
    writeU24LE(anmfPayload, 9, Math.max(0, height - 1))
    writeU24LE(anmfPayload, 12, frame.durationMs)
    // Flags: bit 0 = dispose to background (1), bit 1 = do not blend (1) => 0x03
    anmfPayload[15] = 0x03
    anmfPayload.set(subBytes, 16)
    return makeChunk('ANMF', anmfPayload)
  })

  const body = concatBytes([vp8xChunk, animChunk, ...anmfChunks])
  const riff = new Uint8Array(12 + body.length)
  writeFourCC(riff, 0, 'RIFF')
  writeU32LE(riff, 4, 4 + body.length)
  writeFourCC(riff, 8, 'WEBP')
  riff.set(body, 12)
  return new Blob([riff], { type: 'image/webp' })
}
