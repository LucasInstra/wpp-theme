// Native WhatsApp Sound Sticker sender for WhatsApp Web (via WPP).
//
// WhatsApp's official clients send sound stickers wrapped in Message field 134:
//   Message {
//     134 (FutureProofMessage): {
//       1 (message): Message {
//         26 (stickerMessage): StickerMessage {
//           ...standard sticker fields...,
//           24: varint 0,
//           25: bytes "",
//           26: AudioMessage (audio/ogg; codecs=opus, ptt omitted)
//         }
//       }
//     }
//   }
//
// WhatsApp Web's WAProtoCompile.compileSpec caches compiled specs on
// `spec.internalCompiledSpec`. After registering fields 134 / 24 / 25 / 26 on
// MessageSpec.internalSpec and StickerMessageSpec.internalSpec, we delete
// `internalCompiledSpec` on both specs so WhatsApp Web recompiles them with
// our new fields on the next encode (including 1:1, group, and deviceSentMessage).

import { SOUND_STICKER_MIME } from './oggOpus'

interface SpecInfo {
  field134Name: string
  field24Name: string
  field25Name: string
  field26Name: string
}

interface SoundStickerPayload {
  audioProto: Record<string, any>
  firstFrameLength: number
  isAnimated: boolean
  expiresAt: number
}

let hooksInstalled = false
let resolvedSpec: SpecInfo | null = null

const pendingByChat = new Map<string, SoundStickerPayload[]>()
const matchedByMsgId = new Map<string, SoundStickerPayload>()

function pruneExpired() {
  const now = Date.now()
  for (const [chatKey, list] of pendingByChat.entries()) {
    const alive = list.filter((item) => item.expiresAt > now)
    if (alive.length === 0) pendingByChat.delete(chatKey)
    else if (alive.length !== list.length) pendingByChat.set(chatKey, alive)
  }
  for (const [msgKey, item] of matchedByMsgId.entries()) {
    if (item.expiresAt <= now) matchedByMsgId.delete(msgKey)
  }
}

function base64ToUint8(b64: unknown): Uint8Array | undefined {
  if (b64 instanceof Uint8Array) return b64
  if (typeof b64 !== 'string' || !b64) return undefined
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return undefined
  }
}

function normalizeChatKey(raw: any): string {
  if (!raw) return ''
  if (typeof raw === 'string') return raw
  if (typeof raw._serialized === 'string') return raw._serialized
  if (typeof raw.toString === 'function') return String(raw.toString())
  return ''
}

function webpLengthBeforeExif(bytes: Uint8Array): number {
  let p = 12
  while (p + 8 <= bytes.length) {
    if (
      bytes[p] === 0x45 && // 'E'
      bytes[p + 1] === 0x58 && // 'X'
      bytes[p + 2] === 0x49 && // 'I'
      bytes[p + 3] === 0x46 // 'F'
    ) {
      return p
    }
    const len =
      (bytes[p + 4] |
        (bytes[p + 5] << 8) |
        (bytes[p + 6] << 16) |
        (bytes[p + 7] << 24)) >>>
      0
    p += 8 + len + (len & 1)
  }
  return bytes.length
}

function webpHasAnimChunk(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - 4, 64)
  for (let i = 12; i <= limit; i += 1) {
    if (
      bytes[i] === 0x41 && // 'A'
      bytes[i + 1] === 0x4e && // 'N'
      bytes[i + 2] === 0x49 && // 'I'
      bytes[i + 3] === 0x4d // 'M'
    ) {
      return true
    }
  }
  return false
}

function findFieldNameByNumber(internalSpec: Record<string, any>, fieldNum: number): string | null {
  for (const [name, def] of Object.entries(internalSpec)) {
    if (Array.isArray(def) && def[0] === fieldNum) return name
  }
  return null
}

function patchProtobufSpecs(api: any): SpecInfo {
  if (resolvedSpec) return resolvedSpec

  const loader = api?.loader
  if (!loader || typeof loader.search !== 'function') {
    throw new Error('WPP.loader.search unavailable')
  }

  const pbMod =
    loader.search(
      (m: any) => Boolean(m?.MessageSpec?.internalSpec?.stickerMessage),
      false,
      'ProtobufsE2E',
    ) ??
    loader.search((m: any) => Boolean(m?.MessageSpec?.internalSpec?.stickerMessage), false)

  const MessageSpec = pbMod?.MessageSpec
  const messageSpec = MessageSpec?.internalSpec
  if (!MessageSpec || !messageSpec) {
    throw new Error('Could not locate WhatsApp E2E MessageSpec')
  }

  const stickerEntry = messageSpec.stickerMessage
  const audioEntry = messageSpec.audioMessage
  const futureProofEntry = messageSpec.viewOnceMessage || messageSpec.ephemeralMessage

  const StickerMessageSpec = stickerEntry?.[2]
  const stickerSpec = StickerMessageSpec?.internalSpec
  const AudioMessageSpec = audioEntry?.[2]
  const FutureProofMessageSpec = futureProofEntry?.[2]
  const messageFlag = stickerEntry?.[1]

  if (
    !StickerMessageSpec ||
    !stickerSpec ||
    !AudioMessageSpec ||
    !FutureProofMessageSpec ||
    messageFlag === undefined
  ) {
    throw new Error('Incomplete WhatsApp E2E protobuf spec for sound stickers')
  }

  const uint32Flag = stickerSpec.height?.[1] ?? stickerSpec.width?.[1]
  const bytesFlag = stickerSpec.fileSha256?.[1] ?? stickerSpec.mediaKey?.[1]
  if (uint32Flag === undefined || bytesFlag === undefined) {
    throw new Error('Could not determine protobuf field type flags on StickerMessageSpec')
  }

  let messageSpecMutated = false
  let stickerSpecMutated = false

  // Register or reuse field 134 on MessageSpec.
  let field134Name = findFieldNameByNumber(messageSpec, 134)
  if (!field134Name) {
    field134Name = '__wuiSoundStickerWrap'
    messageSpec[field134Name] = [134, messageFlag, FutureProofMessageSpec]
    messageSpecMutated = true
  }

  // Register or reuse fields 24, 25, 26 on StickerMessageSpec.
  let field24Name = findFieldNameByNumber(stickerSpec, 24)
  if (!field24Name) {
    field24Name = '__wuiSoundStickerF24'
    stickerSpec[field24Name] = [24, uint32Flag]
    stickerSpecMutated = true
  }

  let field25Name = findFieldNameByNumber(stickerSpec, 25)
  if (!field25Name) {
    field25Name = '__wuiSoundStickerF25'
    stickerSpec[field25Name] = [25, bytesFlag]
    stickerSpecMutated = true
  }

  let field26Name = findFieldNameByNumber(stickerSpec, 26)
  if (!field26Name) {
    field26Name = '__wuiSoundStickerAudio'
    stickerSpec[field26Name] = [26, messageFlag, AudioMessageSpec]
    stickerSpecMutated = true
  }

  // CRITICAL: invalidate WAProtoCompile.compileSpec's cached compiled specs so
  // WhatsApp Web recompiles MessageSpec & StickerMessageSpec with the new fields.
  if (messageSpecMutated && 'internalCompiledSpec' in MessageSpec) {
    delete MessageSpec.internalCompiledSpec
  }
  if (stickerSpecMutated && 'internalCompiledSpec' in StickerMessageSpec) {
    delete StickerMessageSpec.internalCompiledSpec
  }

  resolvedSpec = { field134Name, field24Name, field25Name, field26Name }
  return resolvedSpec
}

function wrapExportedFunction(
  api: any,
  fnName: string,
  hint: string,
  wrapper: (orig: (...args: any[]) => any, ...args: any[]) => any,
): boolean {
  const fnRef = api?.whatsapp?.functions?.[fnName]
  const moduleIdMap = api?.whatsapp?._moduleIdMap
  const loader = api?.loader
  let mod: any = null

  if (fnRef && moduleIdMap && typeof moduleIdMap.get === 'function') {
    const modId = moduleIdMap.get(fnRef)
    if (modId && typeof loader?.loadModule === 'function') {
      try {
        mod = loader.loadModule(modId)
      } catch {
        mod = null
      }
    }
  }

  if (!mod || typeof mod[fnName] !== 'function') {
    mod =
      loader?.search?.((m: any) => typeof m?.[fnName] === 'function', false, hint) ??
      loader?.search?.((m: any) => typeof m?.[fnName] === 'function', false)
  }

  if (!mod || typeof mod[fnName] !== 'function') return false

  const original = mod[fnName].bind(mod)
  const wrapped = function (...args: any[]) {
    return wrapper(original, ...args)
  }

  const desc = Object.getOwnPropertyDescriptor(mod, fnName)
  if (desc && !desc.writable && desc.configurable) {
    Object.defineProperty(mod, fnName, {
      configurable: true,
      enumerable: desc.enumerable ?? true,
      writable: true,
      value: wrapped,
    })
  } else {
    mod[fnName] = wrapped
  }
  return true
}

function installSoundStickerHooks(api: any): SpecInfo {
  const spec = patchProtobufSpecs(api)
  if (hooksInstalled) return spec

  const okCreate = wrapExportedFunction(
    api,
    'createMsgProtobuf',
    'CreateMsgProtobuf',
    (orig, ...args) => {
      const proto = orig(...args)
      if (!proto || typeof proto !== 'object' || !proto.stickerMessage) return proto

      const msg = args[0]
      const msgId = normalizeChatKey(msg?.id)
      const chatKey = normalizeChatKey(msg?.to) || normalizeChatKey(msg?.id?.remote)

      pruneExpired()

      let payload: SoundStickerPayload | undefined = msgId ? matchedByMsgId.get(msgId) : undefined
      if (!payload) {
        let queue = chatKey ? pendingByChat.get(chatKey) : undefined
        let queueKey = chatKey
        // Handle @c.us <-> @lid remapping by WhatsApp Web during sendFileMessage.
        if (!queue || queue.length === 0) {
          for (const [k, list] of pendingByChat.entries()) {
            if (list.length > 0) {
              queue = list
              queueKey = k
              break
            }
          }
        }
        if (queue && queue.length > 0) {
          payload = queue.shift()
          if (queue.length === 0) pendingByChat.delete(queueKey)
          if (payload && msgId) {
            matchedByMsgId.set(msgId, { ...payload, expiresAt: Date.now() + 60_000 })
          }
        }
      }

      if (!payload) return proto

      const sm = proto.stickerMessage
      if (payload.isAnimated) sm.isAnimated = true
      sm.firstFrameLength = payload.firstFrameLength
      sm.stickerSentTs = Date.now()
      sm.isLottie = false
      sm.contextInfo = { ...(sm.contextInfo || {}), disappearingMode: { initiator: 0 } }
      // Field 24 (`premium`) is INT32 (type 1) -> must be integer 0 (not boolean).
      // Field 25 (`emojis`) is STRING (type 12) -> empty string "".
      sm[spec.field24Name] = 0
      sm[spec.field25Name] = spec.field25Name === 'emojis' ? '' : new Uint8Array(0)
      sm[spec.field26Name] = payload.audioProto

      return { [spec.field134Name]: { message: proto } }
    },
  )

  if (!okCreate) {
    throw new Error('Could not hook createMsgProtobuf for sound stickers')
  }

  wrapExportedFunction(api, 'mediaTypeFromProtobuf', 'MediaTypeFromProtobuf', (orig, ...args) => {
    const proto = args[0]
    if (proto && typeof proto === 'object' && proto[spec.field134Name]?.message) {
      return orig(proto[spec.field134Name].message)
    }
    return orig(...args)
  })

  wrapExportedFunction(
    api,
    'typeAttributeFromProtobuf',
    'TypeAttributeFromProtobuf',
    (orig, ...args) => {
      const proto = args[0]
      if (proto && typeof proto === 'object' && proto[spec.field134Name]?.message) {
        return orig(proto[spec.field134Name].message)
      }
      return orig(...args)
    },
  )

  hooksInstalled = true
  return spec
}

async function uploadStickerAudioProto(
  api: any,
  chatId: string,
  audioBlob: Blob,
  durationSec: number,
): Promise<Record<string, any>> {
  const wa = api?.whatsapp
  const fns = wa?.functions
  const OpaqueData = wa?.OpaqueData
  const MsgModel = wa?.MsgModel

  if (
    !OpaqueData ||
    !MsgModel ||
    typeof fns?.prepRawMedia !== 'function' ||
    typeof fns?.getMediaPropsNew !== 'function' ||
    typeof fns?.uploadMediaWithPrep !== 'function' ||
    typeof fns?.createMsgProtobuf !== 'function'
  ) {
    throw new Error('WhatsApp Web media upload APIs unavailable for sound sticker audio')
  }

  const audioFile = new File([audioBlob], 'sticker-sound.ogg', { type: SOUND_STICKER_MIME })
  const opaque = await OpaqueData.createFromData(audioFile, SOUND_STICKER_MIME)
  const prep = fns.prepRawMedia(opaque, { isPtt: false })
  const mediaProps = await fns.getMediaPropsNew(prep, { type: 'audio' })

  const msgId = await api.chat.generateMessageID(chatId)
  const fromWid =
    api?.conn?.getMyUserLid?.() ??
    api?.conn?.getMyUserWid?.() ??
    wa?.UserPrefs?.getMaybeMeLidUser?.() ??
    wa?.UserPrefs?.getMaybeMePnUser?.()

  const seconds = Math.max(1, Math.round(durationSec || 1))
  const audioModel = new MsgModel({
    ...mediaProps,
    id: msgId,
    from: fromWid,
    isNewMsg: true,
    type: 'audio',
    ptt: false,
    duration: seconds,
    mimetype: SOUND_STICKER_MIME,
  })

  await audioModel.waitForPrep()
  const uploaded = await fns.uploadMediaWithPrep(audioModel, {
    isMediaCryptoExpectedForChat: true,
    type: 'audio',
  })
  const entry = uploaded?.mediaResult?.mediaEntry
  if (!entry) {
    throw new Error('Failed to upload sound sticker audio to WhatsApp')
  }

  const encFilehash =
    typeof entry.getEncfilehash === 'function' ? entry.getEncfilehash() : entry.encFilehash
  const filehash =
    audioModel.mediaObject?.filehash ??
    (typeof entry.getFilehash === 'function' ? entry.getFilehash() : entry.filehash) ??
    mediaProps?.filehash
  const mediaKey = typeof entry.getMediaKey === 'function' ? entry.getMediaKey() : entry.mediaKey
  const mediaKeyTimestamp =
    typeof entry.getMediaKeyTimestamp === 'function'
      ? entry.getMediaKeyTimestamp()
      : entry.mediaKeyTimestamp
  const directPath = entry.directPath ?? uploaded?.mediaResult?.directPath
  const url =
    entry.deprecatedMms3Url ??
    uploaded?.mediaResult?.deprecatedMms3Url ??
    (typeof directPath === 'string' && directPath.startsWith('/')
      ? `https://mmg.whatsapp.net${directPath}`
      : undefined)
  const fileLength = audioModel.mediaObject?.size ?? audioBlob.size

  audioModel.set({
    body: uploaded.body,
    deprecatedMms3Url: url,
    directPath,
    encFilehash,
    filehash,
    mediaKey,
    mediaKeyTimestamp,
    size: fileLength,
    duration: seconds,
    mimetype: SOUND_STICKER_MIME,
    ptt: false,
  })

  const built = fns.createMsgProtobuf(audioModel)
  const audioProto: Record<string, any> = { ...(built?.audioMessage ?? {}) }

  // Populate directly from the uploaded mediaEntry in case createMsgProtobuf
  // skipped fields on the synthetic MsgModel.
  if (!audioProto.url && url) audioProto.url = url
  if (!audioProto.directPath && directPath) audioProto.directPath = directPath
  if (!audioProto.mediaKey) {
    const mk = base64ToUint8(mediaKey)
    if (mk) audioProto.mediaKey = mk
  }
  if (!audioProto.fileSha256) {
    const sha = base64ToUint8(filehash)
    if (sha) audioProto.fileSha256 = sha
  }
  if (!audioProto.fileEncSha256) {
    const encSha = base64ToUint8(encFilehash)
    if (encSha) audioProto.fileEncSha256 = encSha
  }
  if (!audioProto.fileLength && fileLength) audioProto.fileLength = fileLength
  if (!audioProto.mediaKeyTimestamp && mediaKeyTimestamp != null) {
    audioProto.mediaKeyTimestamp = Number(mediaKeyTimestamp)
  }

  // Official clients omit ptt on sound sticker audio.
  delete audioProto.ptt
  audioProto.mimetype = SOUND_STICKER_MIME
  audioProto.seconds = seconds

  if (!audioProto.directPath || !audioProto.mediaKey || !audioProto.fileEncSha256) {
    console.warn('[wui:sound-sticker] incomplete audio upload entry keys:', {
      entryKeys: Object.keys(entry || {}),
      resultKeys: Object.keys(uploaded?.mediaResult || {}),
    })
    throw new Error('Sound sticker audio upload returned incomplete media metadata')
  }

  return audioProto
}

/**
 * Sends a native WhatsApp Sound Sticker (single sticker message with embedded
 * OGG/Opus audio in StickerMessage field 26 wrapped in Message field 134).
 */
export async function sendNativeSoundSticker(
  api: any,
  chatId: string,
  stickerBlob: Blob,
  audioBlob: Blob,
  audioDurationSec: number,
  quotedId?: string,
): Promise<any> {
  installSoundStickerHooks(api)

  const [audioProto, stickerBuf] = await Promise.all([
    uploadStickerAudioProto(api, chatId, audioBlob, audioDurationSec),
    stickerBlob.arrayBuffer(),
  ])

  const stickerBytes = new Uint8Array(stickerBuf)
  const payload: SoundStickerPayload = {
    audioProto,
    firstFrameLength: webpLengthBeforeExif(stickerBytes),
    isAnimated: webpHasAnimChunk(stickerBytes),
    expiresAt: Date.now() + 30_000,
  }

  const chatKey = normalizeChatKey(chatId)
  const queue = pendingByChat.get(chatKey) ?? []
  queue.push(payload)
  pendingByChat.set(chatKey, queue)

  try {
    return await api.chat.sendFileMessage(chatId, stickerBlob, {
      type: 'sticker',
      ...(quotedId ? { quotedMsg: quotedId } : {}),
    })
  } catch (err) {
    const list = pendingByChat.get(chatKey)
    if (list) {
      const idx = list.indexOf(payload)
      if (idx !== -1) list.splice(idx, 1)
      if (list.length === 0) pendingByChat.delete(chatKey)
    }
    throw err
  }
}
