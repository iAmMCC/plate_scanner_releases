// 辨識引擎：下載一次後離線可用；有 GPU 就和 CPU 比較，用快的。
import { FULL, NEAR, QUICK } from './tracker.js';
import { READER } from './models.js';

const BASE = new URL('../engine/', import.meta.url).href;
const CACHE = 'platewho-engine-1'; // 換引擎或模型時加一，也要改 sw.js
const CHOICE = `${CACHE}-choice`;

const MODELS = {
  plate_detector_dynamic: { type: 'float32', shapes: [NEAR, QUICK, FULL].map((s) => [1, 3, s.h, s.w]) },
  plate_reader: { type: 'uint8', shapes: [[1, READER.h, READER.w, 3]] },
};
// 檔名與大小（位元組），用來顯示下載進度。
const COMMON = { 'plate_detector_dynamic.onnx': 7720832, 'plate_reader.onnx': 3344292 };
const CPU = { 'ort.wasm.min.mjs': 53725, 'ort-wasm-simd-threaded.mjs': 24738, 'ort-wasm-simd-threaded.wasm': 14848852 };
const GPU = { 'ort.webgpu.min.mjs': 70742, 'ort-wasm-simd-threaded.asyncify.mjs': 53457, 'ort-wasm-simd-threaded.asyncify.wasm': 28747738 };

async function hasGpu() {
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    return !!adapter && !(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter);
  } catch {
    return false;
  }
}

/** 這支手機要用哪些檔案、還要下載多少。 */
export async function enginePlan() {
  const gpu = await hasGpu(), files = { ...COMMON, ...(gpu ? GPU : CPU) };
  const missing = [];
  const cache = await openCache();
  for (const name of Object.keys(files)) {
    if (!(await cache?.match(BASE + name))) missing.push(name);
  }
  return { gpu, files, missing, bytes: missing.reduce((sum, name) => sum + files[name], 0) };
}

const openCache = () => globalThis.caches?.open(CACHE).catch(() => null);

/** 下載還沒有的檔案；onProgress 收到 0～1。 */
async function download({ files, missing, bytes }, onProgress) {
  const cache = await openCache();
  let got = 0;
  for (const name of missing) {
    const response = await fetch(BASE + name);
    if (!response.ok) throw new Error(`${name} ${response.status}`);
    const parts = [], reader = response.body.getReader();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
      onProgress(Math.min(1, (got + size) / bytes));
    }
    // 只下載到一半的檔案不能留著，不然以後都打不開。
    if (size !== files[name]) throw new Error(`${name} ${size}`);
    got += size;
    const headers = new Headers(response.headers);
    headers.delete('content-encoding'); // 收到時已經解壓縮
    headers.delete('content-length');
    try {
      await cache?.put(BASE + name, new Response(new Blob(parts), { headers }));
    } catch {
      // 空間不夠就不能離線使用，但這次還是可以辨識。
    }
  }
}

export class Engine {
  #worker;
  #waiting = new Map();
  #next = 0;
  #recovered = -Infinity;
  used = {};

  static async start(onProgress = () => {}) {
    const plan = await enginePlan();
    await download(plan, onProgress);
    const engine = new Engine();
    engine.gpu = plan.gpu;
    await engine.#load(JSON.parse(localStorage.getItem(CHOICE)));
    return engine;
  }

  get usesGpu() {
    return Object.values(this.used).includes('webgpu');
  }

  async #load(chosen, remember = true) {
    this.close();
    this.#worker = new Worker(new URL('engine-worker.js', import.meta.url), { type: 'module' });
    this.#worker.onmessage = ({ data }) => {
      const { ok, fail } = this.#waiting.get(data.id);
      this.#waiting.delete(data.id);
      if (data.error) fail(new Error(data.error));
      else ok(data.result);
    };
    this.#worker.onerror = (e) => {
      for (const { fail } of this.#waiting.values()) fail(new Error(e.message || 'worker'));
      this.#waiting.clear();
    };
    const threads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    try {
      this.used = await this.#call('load', { base: BASE, gpu: this.gpu, threads, chosen, models: MODELS });
    } catch (e) {
      if (!chosen) throw e;
      // 上次的選擇這次不能用（例如瀏覽器更新了），重新比較。
      localStorage.removeItem(CHOICE);
      return this.#load(null);
    }
    if (remember) localStorage.setItem(CHOICE, JSON.stringify(this.used));
  }

  /** GPU 中途失效（例如手機切到背景後）：先重新啟動，一分鐘內又失效才暫時改用 CPU。
   *  已經是 CPU 就沒辦法了，回傳 false。 */
  async recover() {
    if (!this.usesGpu) return false;
    const again = performance.now() - this.#recovered < 60000;
    this.#recovered = performance.now();
    const cpu = Object.fromEntries(Object.keys(MODELS).map((m) => [m, 'wasm']));
    await this.#load(again ? cpu : this.used, !again);
    return true;
  }

  detect(data, { w, h }) {
    return this.#call('run', { model: 'plate_detector_dynamic', data, dims: [1, 3, h, w] }, [data.buffer]);
  }

  read(data) {
    return this.#call('run', { model: 'plate_reader', data, dims: [1, READER.h, READER.w, 3] }, [data.buffer]);
  }

  #call(action, args, transfer = []) {
    return new Promise((ok, fail) => {
      const id = this.#next++;
      this.#waiting.set(id, { ok, fail });
      this.#worker.postMessage({ id, action, ...args }, transfer);
    });
  }

  close() {
    this.#worker?.terminate();
    for (const { fail } of this.#waiting.values()) fail(new Error('closed'));
    this.#waiting.clear();
  }
}
