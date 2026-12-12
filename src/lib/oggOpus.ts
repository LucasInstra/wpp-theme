// Pure-TypeScript OGG/Opus encoder using WebCodecs AudioEncoder + OfflineAudioContext.
// Produces a true RFC 7845 `audio/ogg; codecs=opus` Blob (mono, 48 kHz, ~48 kbps,
// non-negative start_pts = 0) required by WhatsApp's native sound stickers.

export const SOUND_STICKER_MIME = 'audio/ogg; codecs=opus'
export const MAX_STICKER_AUDIO_SEC = 10

const SAMPLE_RATE = 48000
const FRAME_SAMPLES = 960 // 20 ms at 48 kHz
const DEFAULT_PRE_SKIP = 312 // standard libopus 6.5 ms lookahead at 48 kHz

// Standard Ogg CRC-32 lookup table (polynomial 0x04C11DB7, MSB-first, no reflect/xor).
const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let r = i << 24
    for (let j = 0; j < 8; j += 1) {
      r = (r & 0x80000000) !== 0 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0
    }
    table[i] = r >>> 0
  }
  return table
})()

function oggCrc32(bytes: Uint8Array): number {
  let crc = 0
  for (let i = 0; i < bytes.length; i += 1) {
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0
  }
  return crc >>> 0
}

function buildOggPage(opts: {
  headerType: number
  granulePosition: bigint
  serial: number
  sequence: number
  packets: Uint8Array[]
}): Uint8Array {
  const segments: number[] = []
  let payloadLen = 0
  for (const pkt of opts.packets) {
    payloadLen += pkt.length
    let rem = pkt.length
    while (rem >= 255) {
      segments.push(255)
      rem -= 255
    }
    segments.push(rem)
  }

  const headerLen = 27 + segments.length
  const page = new Uint8Array(headerLen + payloadLen)
  const view = new DataView(page.buffer)

  // "OggS"
  page[0] = 0x4f
  page[1] = 0x67
  page[2] = 0x67
  page[3] = 0x53
  page[4] = 0 // capture pattern version
  page[5] = opts.headerType
  view.setBigInt64(6, opts.granulePosition, true)
  view.setUint32(14, opts.serial >>> 0, true)
  view.setUint32(18, opts.sequence >>> 0, true)
  view.setUint32(22, 0, true) // CRC placeholder
  page[26] = segments.length
  for (let i = 0; i < segments.length; i += 1) {
    page[27 + i] = segments[i]
  }

  let offset = headerLen
  for (const pkt of opts.packets) {
    page.set(pkt, offset)
    offset += pkt.length
  }

  view.setUint32(22, oggCrc32(page), true)
  return page
}

function buildOpusHead(channels: number, preSkip: number, inputSampleRate: number): Uint8Array {
  const buf = new Uint8Array(19)
  const view = new DataView(buf.buffer)
  const magic = 'OpusHead'
  for (let i = 0; i < magic.length; i += 1) buf[i] = magic.charCodeAt(i)
  buf[8] = 1 // version
  buf[9] = channels
  view.setUint16(10, preSkip, true)
  view.setUint32(12, inputSampleRate, true)
  view.setInt16(16, 0, true) // output gain
  buf[18] = 0 // channel mapping family
  return buf
}

function buildOpusTags(vendor = 'wpp-ui'): Uint8Array {
  const vendorBytes = new TextEncoder().encode(vendor)
  const buf = new Uint8Array(8 + 4 + vendorBytes.length + 4)
  const view = new DataView(buf.buffer)
  const magic = 'OpusTags'
  for (let i = 0; i < magic.length; i += 1) buf[i] = magic.charCodeAt(i)
  view.setUint32(8, vendorBytes.length, true)
  buf.set(vendorBytes, 12)
  view.setUint32(12 + vendorBytes.length, 0, true) // 0 user comments
  return buf
}

function muxOpusPacketsToOgg(
  packets: Array<{ data: Uint8Array; samples: number }>,
  totalInputSamples: number,
  preSkip: number,
): Uint8Array {
  const serial = (Math.floor(Math.random() * 0x7fffffff) + 1) >>> 0
  const pages: Uint8Array[] = []
  let seq = 0

  pages.push(
    buildOggPage({
      headerType: 0x02, // BOS
      granulePosition: 0n,
      serial,
      sequence: seq++,
      packets: [buildOpusHead(1, preSkip, SAMPLE_RATE)],
    }),
  )

  pages.push(
    buildOggPage({
      headerType: 0x00,
      granulePosition: 0n,
      serial,
      sequence: seq++,
      packets: [buildOpusTags()],
    }),
  )

  const maxGranule = BigInt(preSkip + totalInputSamples)
  let granule = 0n
  let idx = 0

  while (idx < packets.length) {
    const batch: Uint8Array[] = []
    let segCount = 0
    while (idx < packets.length && batch.length < 25) {
      const pkt = packets[idx]
      const neededSegs = Math.floor(pkt.data.length / 255) + 1
      if (batch.length > 0 && segCount + neededSegs > 255) break
      batch.push(pkt.data)
      segCount += neededSegs
      granule += BigInt(pkt.samples)
      idx += 1
    }
    const isLast = idx >= packets.length
    const pageGranule = isLast ? (granule > maxGranule ? maxGranule : granule) : granule
    pages.push(
      buildOggPage({
        headerType: isLast ? 0x04 : 0x00,
        granulePosition: pageGranule,
        serial,
        sequence: seq++,
        packets: batch,
      }),
    )
  }

  let totalLen = 0
  for (const p of pages) totalLen += p.length
  const out = new Uint8Array(totalLen)
  let off = 0
  for (const p of pages) {
    out.set(p, off)
    off += p.length
  }
  return out
}

export interface EncodedStickerAudio {
  blob: Blob
  durationSec: number
}

/**
 * Decodes the audio track from a video or audio File, trims to [startSec, startSec + durationSec]
 * (capped at MAX_STICKER_AUDIO_SEC), resamples to 48 kHz mono PCM starting cleanly at t=0,
 * and encodes a true OGG/Opus Blob via WebCodecs AudioEncoder.
 */
export async function encodeTrimmedOggOpus(
  file: File,
  startSec: number,
  durationSec: number,
): Promise<EncodedStickerAudio | null> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx || typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return null
  }

  const audioCtx = new AudioCtx()
  let decoded: AudioBuffer
  try {
    const raw = await file.arrayBuffer()
    decoded = await audioCtx.decodeAudioData(raw.slice(0))
  } catch {
    return null
  } finally {
    await audioCtx.close().catch(() => undefined)
  }

  const safeStart = Math.max(0, Math.min(startSec, Math.max(0, decoded.duration - 0.1)))
  const safeDur = Math.max(
    0.2,
    Math.min(MAX_STICKER_AUDIO_SEC, durationSec, decoded.duration - safeStart),
  )
  if (!(safeDur >= 0.2)) return null

  const totalSamples = Math.max(FRAME_SAMPLES, Math.round(safeDur * SAMPLE_RATE))
  const offline = new OfflineAudioContext(1, totalSamples, SAMPLE_RATE)
  const src = offline.createBufferSource()
  src.buffer = decoded
  src.connect(offline.destination)
  src.start(0, safeStart, safeDur)
  const rendered = await offline.startRendering()
  const pcm = rendered.getChannelData(0)

  const packets: Array<{ data: Uint8Array; samples: number }> = []
  let preSkip = DEFAULT_PRE_SKIP
  let encodeErr: unknown = null

  const encoder = new AudioEncoder({
    output(chunk, metadata) {
      const copy = new Uint8Array(chunk.byteLength)
      chunk.copyTo(copy)
      const samples =
        chunk.duration && chunk.duration > 0
          ? Math.max(120, Math.round((chunk.duration / 1_000_000) * SAMPLE_RATE))
          : FRAME_SAMPLES
      packets.push({ data: copy, samples })
      const desc = metadata?.decoderConfig?.description
      if (desc && desc.byteLength >= 12) {
        const bytes = ArrayBuffer.isView(desc)
          ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength)
          : new Uint8Array(desc)
        // If Chromium provides an OpusHead description, read its exact pre-skip.
        if (bytes[0] === 0x4f && bytes[1] === 0x70 && bytes[2] === 0x75 && bytes[3] === 0x73) {
          preSkip = bytes[10] | (bytes[11] << 8)
        }
      }
    },
    error(err) {
      encodeErr = err
    },
  })

  const config: AudioEncoderConfig = {
    codec: 'opus',
    sampleRate: SAMPLE_RATE,
    numberOfChannels: 1,
    bitrate: 48000,
    opus: { frameDuration: 20000 },
  }

  encoder.configure(config)

  // Feed PCM in 20 ms (960-sample) frames starting at timestamp 0.
  // Append one trailing silent frame so Opus's lookahead flushes cleanly.
  const paddedTotal = totalSamples + preSkip
  let sampleOffset = 0
  while (sampleOffset < paddedTotal) {
    const frame = new Float32Array(FRAME_SAMPLES)
    const avail = Math.min(FRAME_SAMPLES, Math.max(0, pcm.length - sampleOffset))
    if (avail > 0) {
      frame.set(pcm.subarray(sampleOffset, sampleOffset + avail), 0)
    }
    const data = new AudioData({
      format: 'f32',
      sampleRate: SAMPLE_RATE,
      numberOfChannels: 1,
      numberOfFrames: FRAME_SAMPLES,
      timestamp: Math.round((sampleOffset / SAMPLE_RATE) * 1_000_000),
      data: frame,
    })
    encoder.encode(data)
    data.close()
    sampleOffset += FRAME_SAMPLES
  }

  await encoder.flush()
  encoder.close()

  if (encodeErr) {
    throw encodeErr instanceof Error ? encodeErr : new Error(String(encodeErr))
  }
  if (packets.length === 0) return null

  const oggBytes = muxOpusPacketsToOgg(packets, totalSamples, preSkip)
  const arrayBuf = oggBytes.buffer.slice(
    oggBytes.byteOffset,
    oggBytes.byteOffset + oggBytes.byteLength,
  ) as ArrayBuffer
  return {
    blob: new Blob([arrayBuf], { type: SOUND_STICKER_MIME }),
    durationSec: safeDur,
  }
}
