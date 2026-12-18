/// <reference types="@webgpu/types" />

export type DeviceCheck = { ok: true } | { ok: false; reason: string }
export class GpuFailure extends Error {}

const lostPattern =
  /(?:device[_ ](?:was |is )?(?:lost|removed|reset)|lost (?:the |its )?(?:gpu )?device|vk_error_device_lost|gpu process (?:crashed|exited)|DXGI_ERROR_DEVICE_HUNG)/i

/** Surface the active stage, never private signed URLs or raw GPU driver details. */
export function renderFailure(error: unknown, stage: string) {
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : 'Image processing failed.'
  if (error instanceof GpuFailure) return { message, gpu: true }
  if (lostPattern.test(message))
    return {
      message:
        'GPU connection lost during ' +
        stage +
        '. Your work is safe. Close other GPU apps and check WebGPU again, or continue with CPU tools.',
      gpu: true,
    }
  return { message: message.replace(/https?:\/\/[^\s]+/gi, '[model file]').slice(0, 380), gpu: false }
}

/** Handle uncaught worker errors too, including failures outside a model callback. */
export function workerFault(message: string, stage: string) {
  const failure = renderFailure(message, stage)
  return failure.gpu ? new GpuFailure(failure.message) : new Error(failure.message)
}

// Request the compute limits used by @huggingface/kernels 0.0.1-preview.5.
// The optional shader-f16 path falls back to f32, as in the pinned Bonsai runtime.
function computeOptions(adapter: GPUAdapter): GPUDeviceDescriptor {
  const limits = adapter.limits
  return {
    label: 'MoDiff local GPU check',
    requiredFeatures: adapter.features.has('shader-f16') ? ['shader-f16'] : [],
    requiredLimits: {
      maxBufferSize: limits.maxBufferSize,
      maxStorageBufferBindingSize: limits.maxStorageBufferBindingSize,
      maxStorageBuffersPerShaderStage: limits.maxStorageBuffersPerShaderStage,
      maxComputeWorkgroupStorageSize: limits.maxComputeWorkgroupStorageSize,
      maxComputeInvocationsPerWorkgroup: limits.maxComputeInvocationsPerWorkgroup,
      maxComputeWorkgroupSizeX: limits.maxComputeWorkgroupSizeX,
    },
  }
}

// Exercise a real shader and verify the returned bytes. This cannot establish
// that a complete model fits or that its more demanding kernels will run.
async function readback(device: GPUDevice, signal: AbortSignal) {
  const fp16 = device.features.has('shader-f16')
  const code = `
    ${fp16 ? 'enable f16;' : ''}
    @group(0) @binding(0) var<storage, read_write> result: array<u32>;
    @compute @workgroup_size(4)
    fn main(@builtin(local_invocation_index) i: u32) {
      let x = ${fp16 ? 'f16' : 'f32'}(i);
      result[i] = u32(x * x + 7.0);
    }`
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
  })
  signal.throwIfAborted()
  const output = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })
  const result = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
  try {
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: output } }],
      }),
    )
    pass.dispatchWorkgroups(1)
    pass.end()
    encoder.copyBufferToBuffer(output, 0, result, 0, 16)
    device.queue.submit([encoder.finish()])
    await result.mapAsync(GPUMapMode.READ)
    const values = new Uint32Array(result.getMappedRange())
    const ok = [7, 8, 11, 16].every((expected, i) => values[i] === expected)
    result.unmap()
    if (!ok)
      throw new GpuFailure('The GPU returned incorrect results in the local check. Continue with CPU tools.')
  } finally {
    result.destroy()
    output.destroy()
  }
}

function linuxUnavailable(detail: string): DeviceCheck {
  return {
    ok: false,
    reason:
      detail + ' Keep default graphics settings. Use CPU tools or export your Studio draft for desktop MoDiff.',
  }
}

async function inspect(signal: AbortSignal, compute: boolean): Promise<DeviceCheck> {
  if (!globalThis.isSecureContext)
    return { ok: false, reason: 'Open this site over HTTPS or on localhost to use WebGPU.' }
  const desktopLinux = /\bLinux\b/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)
  if (typeof Worker !== 'function')
    return {
      ok: false,
      reason: 'Browser workers are required for local tools. You can export your Studio draft for desktop MoDiff.',
    }
  if (!navigator.gpu)
    return desktopLinux
      ? linuxUnavailable('This Linux browser does not expose WebGPU.')
      : { ok: false, reason: 'This browser lacks WebGPU support. Try a recent Chrome or Edge browser.' }

  // Use the same adapter request as the pinned Diffusers.js and Kernels
  // loaders. A different backend in the probe would be a false positive.
  let adapter: GPUAdapter | null
  try {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
  } catch (error) {
    if (desktopLinux) return linuxUnavailable('The WebGPU adapter request failed in this Linux browser.')
    throw error
  }
  signal.throwIfAborted()
  const linuxChrome = /Linux.*Chrome\/(\d+)\./.exec(navigator.userAgent)?.[1]
  if (
    !adapter ||
    adapter.info?.isFallbackAdapter ||
    (adapter as GPUAdapter & { isFallbackAdapter?: boolean }).isFallbackAdapter
  )
    return desktopLinux
      ? linuxUnavailable(
          adapter
            ? 'This Linux browser returned a fallback WebGPU adapter.'
            : 'No hardware WebGPU adapter is available in this Linux browser.',
        )
      : {
          ok: false,
          reason: 'No hardware WebGPU adapter was available. Check browser hardware acceleration and GPU drivers.',
        }
  // The two Strix Halo resets exposed different adapter information. In the
  // Chrome 159 OpenGL ES experiment both identity fields were empty. A small
  // compute probe succeeded before the model reset the queue. See STRIX-HALO.md.
  if (linuxChrome === '149' && adapter.info?.vendor === 'amd' && adapter.info.architecture === 'rdna-3')
    return {
      ok: false,
      reason:
        'GPU tools are paused after a GPU reset in testing on Linux with AMD RDNA 3 and Chromium 149. You can still use Studio and CPU tools.',
    }
  if (
    desktopLinux &&
    linuxChrome === '159' &&
    (!adapter.info?.vendor || adapter.info.vendor === 'amd') &&
    adapter.features?.has('core-features-and-limits') === false
  )
    return {
      ok: false,
      reason:
        'GPU tools are paused after a GPU reset in testing with Linux Chromium 159 in compatibility mode. Keep the default graphics settings and use CPU tools.',
    }
  if (!compute) return { ok: true }

  const device = await adapter.requestDevice(computeOptions(adapter))
  try {
    signal.throwIfAborted()
    const lost = device.lost.then(() => {
      throw new GpuFailure('GPU connection lost during the local check. Continue with CPU tools.')
    })
    const abort = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    await Promise.race([lost, abort, readback(device, signal)])
    signal.throwIfAborted()
    return { ok: true }
  } finally {
    device.destroy()
  }
}

/** Passive discovery on page load. Only explicit actions request a compute device in a worker. */
export async function checkDevice({ compute = false } = {}): Promise<DeviceCheck> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<DeviceCheck>((resolve) => {
      timer = setTimeout(() => {
        resolve({ ok: false, reason: 'WebGPU did not respond. Close other GPU applications and check again.' })
        controller.abort()
      }, 12000)
    })
    return await Promise.race([deadline, inspect(controller.signal, compute)])
  } catch (e) {
    return {
      ok: false,
      reason:
        e instanceof GpuFailure
          ? e.message
          : compute
            ? 'This browser could not complete the local GPU check. Try another browser or use CPU tools.'
            : 'The browser denied access to WebGPU. Check hardware acceleration and browser permissions.',
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function requireCompute() {
  const result = await checkDevice({ compute: true })
  if (!result.ok) throw new GpuFailure(result.reason)
}
