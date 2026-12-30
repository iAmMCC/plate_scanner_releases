// 在背景執行兩個辨識模型，畫面才不會卡。
let ort;
const sessions = {};

const actions = {
  /** 載入引擎與模型；gpu 為 true 時兩種都試，用比較快的。回傳每個模型用哪一種。 */
  async load({ base, gpu, threads, chosen, models }) {
    ort = await import(`${base}${gpu ? 'ort.webgpu.min.mjs' : 'ort.wasm.min.mjs'}`);
    ort.env.logLevel = 'error';
    ort.env.wasm.wasmPaths = base;
    ort.env.wasm.numThreads = threads;
    const used = {};
    for (const [name, m] of Object.entries(models)) {
      const response = await fetch(`${base}${name}.onnx`);
      if (!response.ok) throw new Error(`${name} ${response.status}`);
      const file = new Uint8Array(await response.arrayBuffer());
      used[name] = await open(name, file, m, chosen?.[name] ? [chosen[name]] : gpu ? ['webgpu', 'wasm'] : ['wasm']);
    }
    return used;
  },

  async run({ model, data, dims }) {
    return run(sessions[model], data, dims);
  },
};

/** 每個模型先空跑一次（第一次特別慢），再量速度，留下最快的。 */
async function open(name, file, { type, shapes }, providers) {
  let best = null, failure;
  for (const provider of providers) {
    let session;
    try {
      session = await ort.InferenceSession.create(file, {
        executionProviders: provider === 'wasm' ? ['wasm'] : [provider, 'wasm'],
      });
      const blank = shapes.map((dims) => {
        const size = dims.reduce((a, b) => a * b);
        return [type === 'uint8' ? new Uint8Array(size) : new Float32Array(size), dims];
      });
      for (const b of blank) await run(session, ...b);
      let time = Infinity;
      for (let i = 0; i < 3 && providers.length > 1; i++) {
        const from = performance.now();
        for (const b of blank) await run(session, ...b);
        time = Math.min(time, performance.now() - from);
      }
      if (best && best.time <= time) {
        await session.release();
      } else {
        await best?.session.release();
        best = { provider, session, time };
      }
    } catch (e) {
      failure = e; // 這種不能用，試下一種
    }
  }
  if (!best) throw failure;
  sessions[name] = best.session;
  return best.provider;
}

async function run(session, data, dims) {
  const input = new ort.Tensor(data instanceof Uint8Array ? 'uint8' : 'float32', data, dims);
  const outputs = await session.run({ [session.inputNames[0]]: input });
  const result = Float32Array.from(await outputs[session.outputNames[0]].getData());
  for (const t of Object.values(outputs)) t.dispose();
  return result;
}

onmessage = async ({ data: { id, action, ...args } }) => {
  try {
    postMessage({ id, result: await actions[action](args) });
  } catch (e) {
    postMessage({ id, error: String(e?.message ?? e) });
  }
};
