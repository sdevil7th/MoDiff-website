import fs from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import packages from '../package-lock.json' with { type: 'json' }
import tools from '../src/assist/models.json' with { type: 'json' }
import { MEDIA_MODELS, WAN_TEXT, mediaResources } from '../src/media/protocol.ts'

export function licenseNotices(invite) {
  const read = (path) => fs.readFileSync(path, 'utf8')
  const notices = [
    'MoDiff Web · Third-party credits',
    'Created using Bonsai Image by Prism ML',
    'Kandinsky ImageSR 2.0 Q8 · MIT · Copyright (c) 2026 gen-ai-team',
    'https://huggingface.co/kandinskylab/Kandinsky-ImageSR-2.0-GGUF/tree/a7404c7cee2ea0d3dc216dd181102543dc906f5c',
    'https://huggingface.co/kandinskylab/Kandinsky-ImageSR-2.0-Diffusers/tree/0e5c9b4aeab2e9aa5eb2224f4b910187a70f942d',
    'https://huggingface.co/prism-ml/bonsai-image-ternary-4B-mlx-2bit/blob/2c24c81b934a658ba5590cf39088ba929985b4a8/NOTICE.md',
    'The model and GPU kernels are downloaded separately on explicit request.',
    'Wan text encoder and denoiser · Apache-2.0',
    WAN_TEXT,
    mediaResources('wan').weights[1],
    'The MoDiff logo and packaged editor come from the MoDiff project.',
    'The editor on this site uses an offline catalog and an in-browser storage adapter. Its asset paths and availability messages have been adapted for this site.',
    'See /studio/LICENSE, /studio/THIRD_PARTY_LICENSES.txt and /studio/THIRD_PARTY_NOTICES.md.',
    'See /studio/posters/credits.txt for additional template preview credits.',
    'See /gallery/credits.txt for the image attribution and licenses.',
  ]
  const media = Object.entries(MEDIA_MODELS).filter(([key]) => !invite || key !== 'qwen')
  for (const model of [...Object.values(tools), ...media.map(([, model]) => model)]) {
    notices.push(
      model.name + ' · ' + model.license,
      'https://huggingface.co/' + model.id + '/tree/' + model.revision,
    )
  }
  for (const [folder, record] of Object.entries(packages.packages)) {
    if (!folder || record.dev || record.optional) continue
    const name = folder.split('node_modules/').at(-1)
    // Transformers also installs native Node binaries and WebGL dependencies.
    // Only ONNX Runtime Web's WASM backend is included in the browser build.
    if (['onnxruntime-node', 'guid-typescript'].includes(name)) continue
    notices.push(name + ' ' + record.version + ' · ' + record.license)
    if (name === 'onnxruntime-web' || name === 'onnxruntime-common') continue
    const file = fs.readdirSync(folder).find((file) => /^license(?:\.txt|\.md)?$/i.test(file))
    assert(file, 'Missing third-party license for ' + name)
    notices.push(read(join(folder, file)))
  }
  notices.push(read('src/assist/onnx-runtime.txt'))
  return notices.join('\n\n')
}
