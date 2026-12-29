extension WeltJSEngine {
    static let fetchScript = #"""
    (function(g) {
      function failure(name) {
        const error = new Error(name);
        error.name = name;
        return error;
      }
      g.AbortSignal = class AbortSignal {
        constructor() { this.aborted = false; this.listeners = new Set() }
        addEventListener(type, fn) { if (type === 'abort') this.listeners.add(fn) }
        removeEventListener(type, fn) { if (type === 'abort') this.listeners.delete(fn) }
        throwIfAborted() { if (this.aborted) throw this.reason }
        static timeout(ms) {
          const c = new AbortController();
          setTimeout(() => c.abort(failure('TimeoutError')), ms);
          return c.signal;
        }
        static any(signals) {
          const c = new AbortController(), clean = [];
          for (const signal of signals) {
            const abort = () => { c.abort(signal.reason); clean.forEach(fn => fn()) };
            if (signal.aborted) { abort(); break }
            signal.addEventListener('abort', abort);
            clean.push(() => signal.removeEventListener('abort', abort));
          }
          return c.signal;
        }
      };
      g.AbortController = class AbortController {
        constructor() { this.signal = new AbortSignal() }
        abort(reason = failure('AbortError')) {
          const s = this.signal;
          if (s.aborted) return;
          s.aborted = true;
          s.reason = reason;
          for (const fn of s.listeners) fn.call(s, {type:'abort', target:s});
          s.listeners.clear();
        }
      };
      function bytes(v) {
        if (v instanceof Blob) return v.bytes;
        if (v instanceof ArrayBuffer) return new Uint8Array(v);
        if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer,v.byteOffset,v.byteLength);
        return new TextEncoder().encode(String(v));
      }
      function join(parts) {
        const out = new Uint8Array(parts.reduce((size,p) => size+p.length,0));
        let offset = 0;
        for (const p of parts) { out.set(p,offset); offset += p.length }
        return out;
      }
      g.Blob = class Blob {
        constructor(parts=[],opts={}) {
          this.bytes = join(parts.map(bytes));
          this.size = this.bytes.length;
          this.type = String(opts.type || '').replace(/[^ -~]/g,'');
        }
        async arrayBuffer() { return this.bytes.slice().buffer }
        async text() { return new TextDecoder().decode(this.bytes) }
      };
      g.FormData = class FormData {
        constructor() { this.fields = [] }
        append(name,value,filename) { this.fields.push([name,value,filename]) }
      };
      function encode(body,headers) {
        function type(value) {
          if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['Content-Type'] = value;
        }
        if (body instanceof FormData) {
          const boundary = 'welt' + Math.random().toString(36).slice(2);
          type('multipart/form-data; boundary='+boundary);
          const quote = s => String(s).replace(/[\r\n"]/g,encodeURIComponent);
          const chunks = [];
          for (const [key,v,name] of body.fields) {
            let header = '--'+boundary+'\r\nContent-Disposition: form-data; name="'+quote(key)+'"';
            if (v instanceof Blob) header += '; filename="'+quote(name ?? 'blob')+'"\r\nContent-Type: '+(v.type || 'application/octet-stream');
            chunks.push(bytes(header+'\r\n\r\n'),bytes(v),bytes('\r\n'));
          }
          chunks.push(bytes('--'+boundary+'--\r\n'));
          if (chunks.reduce((n,part)=>n+part.length,0)>1048576) {
            for (const part of chunks) {
              for (let i=0;i<part.length;i+=262144) {
                if (!__weltUpload(part.subarray(i,i+262144))) throw new Error('Upload preparation failed');
              }
            }
            return '';
          }
          body = join(chunks);
        } else if (body instanceof Blob && body.type) type(body.type);
        const data = bytes(body);
        let binary = '';
        for (let i=0;i<data.length;i+=8192) binary += String.fromCharCode(...data.subarray(i,i+8192));
        return btoa(binary);
      }
      g.ReadableStream = class ReadableStream {
        constructor(id) {
          this.id = id;
          this.queue = [];
          this.reads = [];
          this.locked = this.used = this.done = false;
        }
        drain() {
          while (this.reads.length && (this.queue.length || this.done)) {
            const [resolve,reject] = this.reads.shift();
            if (this.error) { reject(this.error); continue }
            const value = this.queue.shift();
            if (value) __weltConsume(this.id,value.length);
            resolve({value,done:!value});
          }
        }
        getReader() {
          if (this.locked) throw new TypeError('Body locked');
          this.locked = true;
          return {
            read: () => new Promise((resolve,reject) => {
              this.used = true;
              this.reads.push([resolve,reject]);
              this.drain();
            }),
            cancel: () => this.cancel(),
            releaseLock: () => { this.locked = false }
          };
        }
        async cancel() {
          this.used = true;
          this.queue.length = 0;
          this.done = true;
          this.drain();
          __weltConsume(this.id,-1);
        }
        async *[Symbol.asyncIterator]() {
          const reader = this.getReader();
          try {
            for (;;) {
              const {value,done} = await reader.read();
              if (done) return;
              yield value;
            }
          } finally {
            if (!this.done) await reader.cancel();
            reader.releaseLock();
          }
        }
      };
      const requests = new Map();
      let next = 0;
      g.__weltReceiveFetch = (id,kind,data) => requests.get(id)?.(kind,data);
      g.fetch = async function(input,opts={}) {
        const method = (opts.method || 'GET').toUpperCase(), headers = {};
        const signal = opts.signal;
        function reason() { return signal.reason?.name === 'TimeoutError' ? signal.reason : failure('AbortError') }
        if (signal?.aborted) throw reason();
        if (opts.body != null && (method === 'GET' || method === 'HEAD'))
          throw new TypeError('Request with GET/HEAD method cannot have body.');
        for (const k of Object.keys(opts.headers || {})) headers[k] = String(opts.headers[k]);
        const url = String(input?.url ?? input);
        const payload = opts.body == null ? '' : encode(opts.body,headers);
        const id = ++next, body = new ReadableStream(id);
        async function collect() {
          if (body.used || body.locked) throw new TypeError('Body already consumed');
          const chunks = [];
          for await (const chunk of body) chunks.push(chunk);
          return join(chunks);
        }
        return new Promise((resolve,reject) => {
          function abort() {
            __weltConsume(id,-1);
            receive('error',reason());
          }
          function receive(kind,data) {
            if (kind === 'headers') {
              const {status,statusText,headers} = data;
              resolve({
                body,status,statusText,ok:status>=200 && status<300,
                get bodyUsed() { return body.used },
                headers:{
                  get: name => headers[String(name).toLowerCase()] || null,
                  has: name => String(name).toLowerCase() in headers
                },
                async text() { return new TextDecoder().decode(await collect()) },
                async json() { return JSON.parse(await this.text()) },
                async arrayBuffer() { return (await collect()).buffer },
                async blob() { return new Blob([await collect()],{type:headers['content-type']}) }
              });
            } else if (kind === 'data') {
              body.queue.push(Uint8Array.from(atob(data),c=>c.charCodeAt(0)));
              body.drain();
            } else {
              requests.delete(id);
              signal?.removeEventListener('abort',abort);
              body.done = true;
              if (kind === 'error') {
                body.queue.length = 0;
                body.error = data instanceof Error ? data : new Error(data);
                reject(body.error);
              }
              body.drain();
            }
          }
          requests.set(id,receive);
          signal?.addEventListener('abort',abort);
          __weltFetchNative(id,url,method,headers,payload);
        });
      };
    })(globalThis);
    """#
}
