// Node untuk Android dibangun tanpa ICU: TextDecoder({ fatal: true }) langsung gagal, padahal inti Baileys memakainya.
import util from 'node:util'
const Native = globalThis.TextDecoder
function strictSupported() { try { return Boolean(new Native('utf-8', { fatal: true })) } catch { return false } }
if (!strictSupported()) {
  class TextDecoder {
    #fatal; #native
    constructor(encoding = 'utf-8', options = {}) {
      this.#fatal = Boolean(options?.fatal)
      this.#native = new Native(encoding, { ignoreBOM: Boolean(options?.ignoreBOM) })
    }
    get encoding() { return this.#native.encoding }
    get fatal() { return this.#fatal }
    get ignoreBOM() { return this.#native.ignoreBOM }
    decode(input, options) {
      const text = this.#native.decode(input, options)
      // Karakter pengganti muncul kalau byte rusak, tapi bisa juga memang ada di teks: bandingkan byte aslinya
      if (this.#fatal && !options?.stream && text.includes('\ufffd')) {
        const bytes = ArrayBuffer.isView(input) ? Buffer.from(input.buffer, input.byteOffset, input.byteLength) : Buffer.from(input)
        const back = Buffer.from(text, 'utf8')
        if (!bytes.equals(back) && !bytes.subarray(3).equals(back)) throw new TypeError('The encoded data was not valid for encoding utf-8')
      }
      return text
    }
  }
  globalThis.TextDecoder = TextDecoder
  util.TextDecoder = TextDecoder
}
