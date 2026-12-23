export class GoWASIError extends Error {
  constructor(code, message) { super(message); this.name = "GoWASIError"; this.code = code; }
}

const ERRNO = Object.freeze({ success: 0, badf: 8, notcapable: 76 });

function decodeBase64(value) {
  if (typeof value !== "string" || value.length === 0 || value.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new GoWASIError("invalid_wasm_base64", "Invalid Go WASM base64 payload");
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const output = new Uint8Array((value.length / 4) * 3 - padding);
  let offset = 0;
  for (let i = 0; i < value.length; i += 4) {
    const a = alphabet.indexOf(value[i]);
    const b = alphabet.indexOf(value[i + 1]);
    const c = value[i + 2] === "=" ? 0 : alphabet.indexOf(value[i + 2]);
    const d = value[i + 3] === "=" ? 0 : alphabet.indexOf(value[i + 3]);
    const packed = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < output.length) output[offset++] = (packed >>> 16) & 255;
    if (offset < output.length) output[offset++] = (packed >>> 8) & 255;
    if (offset < output.length) output[offset++] = packed & 255;
  }
  return output;
}

class WasiExit extends Error {
  constructor(code) { super("WASI_EXIT:" + code); this.code = code; }
}

/** Run a small Go GOOS=wasip1 binary without filesystem, sockets or process access. */
export async function runGoWASI(base64Wasm, args = [], options = {}) {
  if (typeof WebAssembly !== "object" || typeof WebAssembly.instantiate !== "function") {
    throw new GoWASIError("wasm_unavailable", "WebAssembly is unavailable in this runtime");
  }
  if (!Array.isArray(args) || args.length > 32 ||
      args.some((arg) => typeof arg !== "string" || arg.length > 65536)) {
    throw new GoWASIError("invalid_wasi_args", "Invalid WASI arguments");
  }
  const wasmBytes = decodeBase64(base64Wasm);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const argv = [options.programName ?? "ton-verifier.wasm", ...args];
  const encodedArgs = argv.map((arg) => encoder.encode(arg));
  const argsBytes = encodedArgs.reduce((sum, item) => sum + item.length + 1, 0);
  let memory = null;
  let stdout = "";
  let stderr = "";
  const view = () => {
    if (!memory) throw new GoWASIError("wasi_memory_unavailable", "WASM memory is not initialized");
    return new DataView(memory.buffer);
  };
  const writeText = (target, text) => target === 2 ? stderr += text : stdout += text;
  const wasi = {
    args_sizes_get(argcPtr, argvBufSizePtr) {
      view().setUint32(argcPtr, encodedArgs.length, true);
      view().setUint32(argvBufSizePtr, argsBytes, true);
      return ERRNO.success;
    },
    args_get(argvPtr, argvBufPtr) {
      let cursor = argvBufPtr;
      for (let i = 0; i < encodedArgs.length; i += 1) {
        view().setUint32(argvPtr + i * 4, cursor, true);
        const bytes = encodedArgs[i];
        new Uint8Array(memory.buffer, cursor, bytes.length).set(bytes);
        cursor += bytes.length;
        new Uint8Array(memory.buffer, cursor, 1)[0] = 0;
        cursor += 1;
      }
      return ERRNO.success;
    },
    environ_sizes_get(countPtr, sizePtr) {
      view().setUint32(countPtr, 0, true);
      view().setUint32(sizePtr, 0, true);
      return ERRNO.success;
    },
    environ_get() { return ERRNO.success; },
    fd_write(fd, iovsPtr, iovsLen, writtenPtr) {
      if (fd !== 1 && fd !== 2) return ERRNO.badf;
      let total = 0;
      for (let i = 0; i < iovsLen; i += 1) {
        const ptr = view().getUint32(iovsPtr + i * 8, true);
        const length = view().getUint32(iovsPtr + i * 8 + 4, true);
        if (ptr + length > memory.buffer.byteLength) return ERRNO.badf;
        writeText(fd, decoder.decode(new Uint8Array(memory.buffer, ptr, length)));
        total += length;
      }
      view().setUint32(writtenPtr, total, true);
      return ERRNO.success;
    },
    random_get(ptr, length) {
      if (!globalThis.crypto?.getRandomValues) return ERRNO.notcapable;
      for (let offset = 0; offset < length; offset += 65536) {
        const size = Math.min(65536, length - offset);
        globalThis.crypto.getRandomValues(new Uint8Array(memory.buffer, ptr + offset, size));
      }
      return ERRNO.success;
    },
    clock_time_get(_clockId, _precision, timePtr) {
      view().setBigUint64(timePtr, BigInt(Date.now()) * 1000000n, true);
      return ERRNO.success;
    },
    sched_yield() { return ERRNO.success; },
    poll_oneoff(_subscriptions, _events, _count, eventsCountPtr) {
      view().setUint32(eventsCountPtr, 0, true);
      return ERRNO.success;
    },
    fd_close() { return ERRNO.success; },
    fd_fdstat_get(fd, ptr) {
      if (fd > 2) return ERRNO.badf;
      new Uint8Array(memory.buffer, ptr, 24).fill(0);
      new Uint8Array(memory.buffer, ptr, 1)[0] = 2;
      return ERRNO.success;
    },
    fd_fdstat_set_flags(fd) { return fd <= 2 ? ERRNO.success : ERRNO.badf; },
    fd_prestat_get() { return ERRNO.badf; },
    fd_prestat_dir_name() { return ERRNO.badf; },
    proc_exit(code) { throw new WasiExit(code); }
  };

  let instance;
  try {
    ({ instance } = await WebAssembly.instantiate(wasmBytes, { wasi_snapshot_preview1: wasi }));
    memory = instance.exports.memory;
    if (!memory || typeof instance.exports._start !== "function") {
      throw new GoWASIError("invalid_wasi_module", "Expected a Go WASI module exporting memory and _start");
    }
    try { instance.exports._start(); }
    catch (error) {
      if (!(error instanceof WasiExit) || error.code !== 0) throw error;
    }
  } catch (error) {
    if (error instanceof GoWASIError) throw error;
    if (error instanceof WasiExit && error.code === 0) {
      return Object.freeze({ stdout, stderr, exitCode: 0 });
    }
    throw new GoWASIError("wasi_execution_failed", String(error?.message ?? error));
  }
  return Object.freeze({ stdout, stderr, exitCode: 0 });
}
