// Builds the init script (added via addInitScript) that applies one
// deterministic fingerprint profile to a page context.
//
// Patched surfaces: webdriver, hardwareConcurrency, deviceMemory, languages,
// screen/avail/colorDepth, outer window dims, WebGL vendor+renderer,
// shader precision, canvas readback noise, AudioBuffer noise,
// window.chrome stub — with native Function.prototype.toString masking.

export function buildInitScript(fp) {
  const cfg = JSON.stringify({
    seedInt: fp.seedInt,
    hardwareConcurrency: fp.hardwareConcurrency,
    deviceMemory: fp.deviceMemory,
    languages: fp.languages,
    screen: fp.screen,
    availWidth: fp.availWidth,
    availHeight: fp.availHeight,
    outerWidth: fp.outerWidth,
    outerHeight: fp.outerHeight,
    colorDepth: fp.colorDepth,
    audioLatency: fp.audioLatency,
    webgl: fp.webgl,
    minimal: process.env.STEALTH_MINIMAL === '1',
  });

  return `(() => {
  'use strict';
  // Only patch the top-level document. Sub-frames (payment widgets, hosted
  // card fields, captchas) run clean, so third-party form scripts don't break.
  if (window.top !== window) return;
  // Also skip payment / third-party hosts: if one opens as its own tab (e.g. the
  // Wallet page at payments.ubereats.com) its hosted card fields must run clean.
  var _h = location.hostname;
  var _ok = (/(^|\.)ubereats\.com$/.test(_h) && !/^payments\./.test(_h)) || /(^|\.)auth\.uber\.com$/.test(_h) || /(^|\.)account\.uber\.com$/.test(_h);
  if (!_ok) return;
  const P = ${cfg};
  const SEED = P.seedInt >>> 0;

  // ---------- native toString masking ----------
  const origToString = Function.prototype.toString;
  const fakeSources = new WeakMap();
  const mark = (fn, src) => {
    fakeSources.set(fn, src || 'function () { [native code] }');
    return fn;
  };
  const toStringMask = new Proxy(origToString, {
    apply(target, thisArg, args) {
      if (typeof thisArg === 'function' && fakeSources.has(thisArg)) {
        return fakeSources.get(thisArg);
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
  try {
    Object.defineProperty(Function.prototype, 'toString', {
      value: toStringMask, writable: true, configurable: true, enumerable: false,
    });
  } catch (e) {}

  const defGet = (obj, prop, fn, enumerable) => {
    try {
      Object.defineProperty(obj, prop, {
        get: mark(fn), configurable: true, enumerable: enumerable !== false,
      });
    } catch (e) {}
  };

  // ---------- navigator ----------
  const nd = (prop, val) => {
    const getter = function () { return val; };
    try {
      Object.defineProperty(Navigator.prototype, prop, {
        get: mark(getter), configurable: true, enumerable: true,
      });
    } catch (e) {
      try { defGet(navigator, prop, getter, false); } catch (_) {}
    }
  };
  nd('webdriver', false);
  nd('hardwareConcurrency', P.hardwareConcurrency);
  nd('deviceMemory', P.deviceMemory);
  nd('language', P.languages[0]);
  nd('languages', Object.freeze(P.languages.slice()));

  // ---------- screen ----------
  // Metrics come precomputed from the fingerprint so availHeight/outerHeight
  // stay coherent with the reported deviceScaleFactor (dpr-aware taskbar).
  const COLOR_DEPTH = (typeof P.colorDepth === 'number') ? P.colorDepth : 24;
  defGet(Screen.prototype, 'width', function () { return P.screen.w; });
  defGet(Screen.prototype, 'height', function () { return P.screen.h; });
  defGet(window, 'devicePixelRatio', function () { return P.screen.dpr; });
  defGet(Screen.prototype, 'availWidth', function () { return P.availWidth != null ? P.availWidth : P.screen.w; });
  defGet(Screen.prototype, 'availHeight', function () { return P.availHeight != null ? P.availHeight : P.screen.h; });
  defGet(Screen.prototype, 'colorDepth', function () { return COLOR_DEPTH; });
  defGet(Screen.prototype, 'pixelDepth', function () { return COLOR_DEPTH; });
  defGet(window, 'outerWidth', function () { return P.outerWidth != null ? P.outerWidth : P.screen.w; });
  defGet(window, 'outerHeight', function () { return P.outerHeight != null ? P.outerHeight : P.screen.h; });
  defGet(window, 'screenX', function () { return 0; });
  defGet(window, 'screenY', function () { return 0; });
  defGet(window, 'screenLeft', function () { return 0; });
  defGet(window, 'screenTop', function () { return 0; });

  // window.chrome stub only if missing
  if (!window.chrome) {
    try { window.chrome = { runtime: {}, csi: function () {}, loadTimes: function () {} }; } catch (e) {}
  }

  // ---------- WebGL ----------
  const patchGL = (proto) => {
    if (!proto) return;
    const og = proto.getParameter;
    if (og) {
      proto.getParameter = mark(function (p) {
        if (p === 37445) return P.webgl.unmaskedVendor;
        if (p === 37446) return P.webgl.unmaskedRenderer;
        return og.apply(this, arguments);
      });
    }
    const osp = proto.getShaderPrecisionFormat;
    if (osp) {
      proto.getShaderPrecisionFormat = mark(function (shaderType, precisionType) {
        const pr = shaderType === 0x8B31
          ? P.webgl.precisionVertex
          : P.webgl.precisionFragment;
        return { rangeMin: pr.rangeMin, rangeMax: pr.rangeMax, precision: pr.precision };
      });
    }
  };
  patchGL(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
  patchGL(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);

  // ---------- canvas readback noise ----------
  if (!P.minimal) {
  const MAX_CANVAS_PX = 600000;
  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
  const origPutImageData = CanvasRenderingContext2D.prototype.putImageData;
  const noiseInto = (img) => {
    const d = img.data;
    const n = d.length >> 2;
    if (!n) return;
    const picks = Math.min(24, Math.max(1, Math.floor(n / 512)));
    for (let i = 0; i < picks; i++) {
      const hsh = (Math.imul(i + 1, 2654435761) ^ SEED) >>> 0;
      const idx = (hsh % n) * 4;
      for (let c = 0; c < 3; c++) {
        const v = d[idx + c] + (((hsh >>> (10 + c)) & 1) ? 1 : -1);
        d[idx + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  };
  CanvasRenderingContext2D.prototype.getImageData = mark(function (x, y, w, h) {
    const img = origGetImageData.apply(this, arguments);
    try { noiseInto(img); } catch (e) {}
    return img;
  });

  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = mark(function () {
    try {
      if (this.width > 0 && this.height > 0 && this.width * this.height <= MAX_CANVAS_PX) {
        const c = document.createElement('canvas');
        c.width = this.width; c.height = this.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(this, 0, 0);
        const img = origGetImageData.call(ctx, 0, 0, c.width, c.height);
        noiseInto(img);
        origPutImageData.call(ctx, img, 0, 0);
        return origToDataURL.apply(c, arguments);
      }
    } catch (e) {}
    return origToDataURL.apply(this, arguments);
  });

  const origToBlob = HTMLCanvasElement.prototype.toBlob;
  if (origToBlob) {
    HTMLCanvasElement.prototype.toBlob = mark(function (cb) {
      try {
        if (this.width > 0 && this.height > 0 && this.width * this.height <= MAX_CANVAS_PX) {
          const c = document.createElement('canvas');
          c.width = this.width; c.height = this.height;
          const ctx = c.getContext('2d');
          ctx.drawImage(this, 0, 0);
          const img = origGetImageData.call(ctx, 0, 0, c.width, c.height);
          noiseInto(img);
          origPutImageData.call(ctx, img, 0, 0);
          return origToBlob.apply(c, arguments);
        }
      } catch (e) {}
      return origToBlob.apply(this, arguments);
    });
  }

  // ---------- audio latency ----------
  // AudioContext.baseLatency is a stable per-device float FingerprintJS reads.
  // Pin it to the profile value so it matches across loads instead of varying.
  if (typeof P.audioLatency === 'number') {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC && AC.prototype) {
        defGet(AC.prototype, 'baseLatency', function () { return P.audioLatency; });
      }
    } catch (e) {}
  }

  // ---------- audio noise ----------
  if (window.AudioBuffer && AudioBuffer.prototype && AudioBuffer.prototype.getChannelData) {
    const origGCD = AudioBuffer.prototype.getChannelData;
    const done = new WeakSet();
    AudioBuffer.prototype.getChannelData = mark(function () {
      const data = origGCD.apply(this, arguments);
      if (data && data.length && !done.has(data)) {
        done.add(data);
        const step = Math.max(1, Math.floor(data.length / 32));
        for (let i = 0; i < data.length; i += step) {
          const hsh = (Math.imul(i + 1, 2654435761) ^ SEED) >>> 0;
          const delta = ((hsh % 5) - 2) * 1e-6;
          data[i] = data[i] + delta;
        }
      }
      return data;
    });
  }

  // ---------- Web Worker coverage ----------
  // FingerprintJS computes part of the fingerprint inside a blob Web Worker.
  // Wrap Worker(): a bootstrap worker applies the same overrides in worker
  // scope, then the original worker blob text (sent from the main thread)
  // is loaded via importScripts. Messages are queued until the code is live.
  try {
    const wp = ${JSON.stringify(workerPrescriptFor(fp))};
    const blobMap = new Map();
    const _create = URL.createObjectURL.bind(URL);
    const _revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = mark(function (o) {
      const u = _create(o);
      try { blobMap.set(u, o); } catch (e) {}
      return u;
    }, 'function createObjectURL() { [native code] }');
    URL.revokeObjectURL = mark(function (u) {
      try { blobMap.delete(u); } catch (e) {}
      return _revoke(u);
    }, 'function revokeObjectURL() { [native code] }');

    const OrigWorker = window.Worker;
    if (OrigWorker) {
      const proxied = new Proxy(OrigWorker, {
        construct(target, args) {
          try {
            if (args[1] && args[1].type === 'module') return new target(...args);
            const blob = blobMap.get(String(args[0]));
            if (!blob || typeof blob.text !== 'function') return new target(...args);
            const q = [];
            let real = null;
            let userOnMsg = null, userOnErr = null;
            const msgL = [], errL = [];
            const attach = function (w) {
              real = w;
              w.addEventListener('message', function (ev) {
                if (userOnMsg) { try { userOnMsg.call(proxyObj, ev); } catch (e) {} }
                for (let i = 0; i < msgL.length; i++) { try { msgL[i].call(proxyObj, ev); } catch (e) {} }
              });
              w.addEventListener('error', function (ev) {
                if (userOnErr) { try { userOnErr.call(proxyObj, ev); } catch (e) {} }
                for (let i = 0; i < errL.length; i++) { try { errL[i].call(proxyObj, ev); } catch (e) {} }
              });
              for (let i = 0; i < q.length; i++) { try { w.postMessage.apply(w, q[i]); } catch (e) {} }
              q.length = 0;
            };
            const proxyObj = {
              postMessage: function () { if (!real) q.push(Array.prototype.slice.call(arguments)); else real.postMessage.apply(real, arguments); },
              terminate: function () { try { if (real) real.terminate(); } catch (e) {} },
              addEventListener: function (t, fn) { if (t === 'message') msgL.push(fn); else if (t === 'error') errL.push(fn); },
              removeEventListener: function (t, fn) { const a = t === 'message' ? msgL : errL; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
              dispatchEvent: function () { return true; },
              get onmessage() { return userOnMsg; },
              set onmessage(fn) { userOnMsg = fn; },
              get onerror() { return userOnErr; },
              set onerror(fn) { userOnErr = fn; },
            };
            // FJS validates worker instanceof Worker — keep the prototype chain
            try { Object.setPrototypeOf(proxyObj, OrigWorker.prototype); } catch (e) {}
            blob.text().then(function (code) {
              try {
                const src = wp + '\\n;\\n' + code;
                const url = _create(new Blob([src], { type: 'application/javascript' }));
                attach(new target(url, args[1]));
              } catch (e) {
                try { attach(new target(args[0], args[1])); } catch (e2) {}
              }
            }).catch(function () {
              try { attach(new target(args[0], args[1])); } catch (e2) {}
            });
            return proxyObj;
          } catch (e) {
            return new target(...args);
          }
        },
      });
      mark(proxied, 'function Worker() { [native code] }');
      window.Worker = proxied;
    }
  } catch (e) {}

  // ---------- misc automation flags ----------
  if (!P.minimal) {
    try {
      Object.defineProperty(navigator, 'plugins', {
        get: mark(function () { return Navigator.prototype.plugins; }),
        configurable: true,
      });
    } catch (e) {}
  }
  }
})();`;
}

// Runs in the worker scope before the original worker script.
function workerPrescriptFor(fp) {
  const P = JSON.stringify({
    seedInt: fp.seedInt,
    hardwareConcurrency: fp.hardwareConcurrency,
    deviceMemory: fp.deviceMemory,
    languages: fp.languages,
    webgl: fp.webgl,
  });
  return `(() => {
  'use strict';
  const P = ${P};
  const SEED = P.seedInt >>> 0;

  const origToString = Function.prototype.toString;
  const fakeSources = new WeakMap();
  const mark = (fn, src) => {
    fakeSources.set(fn, src || 'function () { [native code] }');
    return fn;
  };
  const toStringMask = new Proxy(origToString, {
    apply(target, thisArg, args) {
      if (typeof thisArg === 'function' && fakeSources.has(thisArg)) return fakeSources.get(thisArg);
      return Reflect.apply(target, thisArg, args);
    },
  });
  try {
    Object.defineProperty(Function.prototype, 'toString', {
      value: toStringMask, writable: true, configurable: true, enumerable: false,
    });
  } catch (e) {}

  const nd = (prop, val) => {
    const getter = mark(function () { return val; });
    try {
      const proto = typeof WorkerNavigator !== 'undefined' ? WorkerNavigator.prototype : null;
      if (proto) Object.defineProperty(proto, prop, { get: getter, configurable: true, enumerable: true });
    } catch (e) {
      try { Object.defineProperty(self.navigator, prop, { get: getter, configurable: true }); } catch (_) {}
    }
  };
  nd('hardwareConcurrency', P.hardwareConcurrency);
  nd('deviceMemory', P.deviceMemory);
  nd('language', P.languages[0]);
  nd('languages', Object.freeze(P.languages.slice()));

  const patchGL = (proto) => {
    if (!proto) return;
    const og = proto.getParameter;
    if (og) {
      proto.getParameter = mark(function (p) {
        if (p === 37445) return P.webgl.unmaskedVendor;
        if (p === 37446) return P.webgl.unmaskedRenderer;
        return og.apply(this, arguments);
      });
    }
    const osp = proto.getShaderPrecisionFormat;
    if (osp) {
      proto.getShaderPrecisionFormat = mark(function (shaderType) {
        const pr = shaderType === 0x8B31 ? P.webgl.precisionVertex : P.webgl.precisionFragment;
        return { rangeMin: pr.rangeMin, rangeMax: pr.rangeMax, precision: pr.precision };
      });
    }
    const orp = proto.readPixels;
    if (orp) {
      proto.readPixels = mark(function (x, y, w, h, format, type, pixels) {
        const r = orp.apply(this, arguments);
        try {
          if (pixels && pixels.length && w * h <= 600000) {
            const n = pixels.length;
            const picks = Math.min(16, Math.max(1, Math.floor(n / 256)));
            for (let i = 0; i < picks; i++) {
              const hsh = (Math.imul(i + 1, 2654435761) ^ SEED) >>> 0;
              const idx = hsh % n;
              pixels[idx] = (pixels[idx] + ((hsh & 1) ? 1 : -1)) & (type === 5121 ? 255 : 0xffffffff);
            }
          }
        } catch (e) {}
        return r;
      });
    }
  };
  try { patchGL(typeof WebGLRenderingContext !== 'undefined' && WebGLRenderingContext.prototype); } catch (e) {}
  try { patchGL(typeof WebGL2RenderingContext !== 'undefined' && WebGL2RenderingContext.prototype); } catch (e) {}

  const noiseInto = (img) => {
    const d = img.data;
    const n = d.length >> 2;
    if (!n) return;
    const picks = Math.min(24, Math.max(1, Math.floor(n / 512)));
    for (let i = 0; i < picks; i++) {
      const hsh = (Math.imul(i + 1, 2654435761) ^ SEED) >>> 0;
      const idx = (hsh % n) * 4;
      for (let c = 0; c < 3; c++) {
        const v = d[idx + c] + (((hsh >>> (10 + c)) & 1) ? 1 : -1);
        d[idx + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  };

  try {
    if (typeof OffscreenCanvasRenderingContext2D !== 'undefined') {
      const oget = OffscreenCanvasRenderingContext2D.prototype.getImageData;
      OffscreenCanvasRenderingContext2D.prototype.getImageData = mark(function () {
        const img = oget.apply(this, arguments);
        try { noiseInto(img); } catch (e) {}
        return img;
      });
    }
  } catch (e) {}

  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const originalConvert = OffscreenCanvas.prototype.convertToBlob;
      if (originalConvert) {
        OffscreenCanvas.prototype.convertToBlob = mark(function () {
          try {
            if (this.width > 0 && this.height > 0 && this.width * this.height <= 600000) {
              const copy = new OffscreenCanvas(this.width, this.height);
              const ctx = copy.getContext('2d');
              ctx.drawImage(this, 0, 0);
              const img = ctx.getImageData(0, 0, copy.width, copy.height);
              noiseInto(img);
              ctx.putImageData(img, 0, 0);
              return originalConvert.apply(copy, arguments);
            }
          } catch (e) {}
          return originalConvert.apply(this, arguments);
        });
      }
      const originalGetContext = OffscreenCanvas.prototype.getContext;
      if (originalGetContext) {
        OffscreenCanvas.prototype.getContext = mark(function (type) {
          const ctx = originalGetContext.apply(this, arguments);
          return ctx;
        });
      }
    }
  } catch (e) {}
})();
`;
}
