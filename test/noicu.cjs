// Meniru Node Android tanpa ICU
const util = require('util'), O = util.TextDecoder
class TD { constructor(e = 'utf-8', o = {}) { if (o?.fatal) { const x = new TypeError('"fatal" option is not supported on Node.js compiled without ICU'); x.code = 'ERR_NO_ICU'; throw x } this.d = new O(e, o) } decode(...a) { return this.d.decode(...a) } get encoding() { return this.d.encoding } }
util.TextDecoder = TD; globalThis.TextDecoder = TD; delete globalThis.Intl
for (const [p, fs] of [[Date.prototype, ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString']], [Number.prototype, ['toLocaleString']]]) for (const f of fs) p[f] = function () { return 'TANPA-ICU' }
