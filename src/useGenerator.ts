import { useEffect, useRef, useState } from 'react'
import type { GenerationProgress } from './generation'
import { MODEL, isOutputSize } from './generation/protocol'
import { GpuFailure } from './generation/device'
import { seedValue } from './core'
import type { Picture } from './core'

type Engine = typeof import('./generation')
type Job = { prompt: string; seed: number; size: number }
type Device = 'checking' | 'ready' | 'unavailable'
export function useGenerator(initial: Picture, show: (pic: Picture) => void) {
  const [device, setDevice] = useState<Device>('checking')
  const [checked, setChecked] = useState(false)
  const [reason, setReason] = useState('')
  const [engine, setEngine] = useState<Engine>()
  const [prompt, setPrompt] = useState(initial.prompt)
  const [suggestion, setSuggestion] = useState(initial.prompt)
  const deliver = useRef(show)
  useEffect(() => {
    deliver.current = show
  }, [show])
  const [seed, setSeed] = useState(String(initial.seed ?? 42))
  const [size, setSize] = useState<number>(MODEL.width)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<GenerationProgress>()
  const [loading, setLoading] = useState(false)
  const [job, setJob] = useState<Job>()
  const [resident, setResident] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [cacheMessage, setCacheMessage] = useState('')
  const controller = useRef<AbortController | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    const probe = new AbortController()
    setChecked(false)
    setDevice('checking')
    setReason('')
    import('./generation')
      .then(async (module) => {
        if (!active) return
        setEngine(module)
        const status = retry ? await module.probeGpu(probe.signal) : await module.checkDevice()
        if (!active) return
        setDevice(status.ok ? 'ready' : 'unavailable')
        setChecked(status.ok && retry > 0)
        if (!status.ok)
          setReason(
            status.reason ||
              'WebGPU is unavailable. Try a current desktop Chrome or Edge browser with GPU acceleration.',
          )
      })
      .catch(() => {
        if (!active) return
        setDevice('unavailable')
        setReason('The browser generator could not start. Check your connection and browser, then try again.')
      })
    return () => {
      active = false
      probe.abort()
    }
  }, [retry])

  useEffect(() => {
    function leave() {
      controller.current?.abort()
      if (engine) void engine.dispose().catch(() => {})
      setResident(false)
    }
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
  }, [engine])

  function edit(p: Picture, draft?: { prompt: string; seed: string; size?: number }) {
    setSuggestion(p.prompt)
    setPrompt(draft?.prompt ?? p.prompt)
    setSeed(draft?.seed ?? String(p.seed ?? 42))
    if (isOutputSize(draft?.size)) setSize(draft.size)
    else if (p.model === MODEL.name && isOutputSize(p.width) && p.width === p.height) setSize(p.width)
    setError('')
  }
  async function free() {
    if (!engine || controller.current || loading) return
    setLoading(true)
    try {
      await engine.dispose()
      setResident(false)
      setError('')
    } catch {
      setError('Failed to release the model. Close this tab to release GPU resources.')
    } finally {
      setLoading(false)
    }
  }
  async function clearCache() {
    if (!engine || controller.current || loading) return false
    setLoading(true)
    setCacheMessage('')
    try {
      await engine.clearModelCache()
      setCacheMessage('Bonsai weights removed. Browser workflows kept.')
      return true
    } catch (e) {
      setCacheMessage(e instanceof Error ? e.message : 'Could not remove the model cache.')
      return false
    } finally {
      setResident(false)
      setLoading(false)
    }
  }
  function gpuError(e: unknown) {
    if (!(e instanceof GpuFailure)) return
    setJob(undefined)
    setResident(false)
    setChecked(false)
    setReason(e.message)
    setDevice('unavailable')
  }
  async function start(request: Job, receive?: (picture: Picture) => void) {
    if (!engine || controller.current || loading || device !== 'ready') return
    setJob(undefined)
    setCacheMessage('')
    setError('')
    const run = new AbortController()
    controller.current = run
    setProgress({ stage: 'checking', label: 'Checking your device' })
    try {
      const blob = await engine.generate({
        ...request,
        signal: run.signal,
        onProgress: (p) => {
          if (!run.signal.aborted && controller.current === run) setProgress(p)
        },
      })
      run.signal.throwIfAborted()
      if (blob.type !== 'image/png' || !blob.size) throw Error('The browser did not return a PNG.')
      const { name } = engine.MODEL
      const width = request.size,
        height = request.size
      const image = await createImageBitmap(blob)
      const sizeOK = image.width === width && image.height === height
      image.close()
      if (!sizeOK) throw Error('Unexpected result dimensions.')
      run.signal.throwIfAborted()
      setResident(true)
      setChecked(true)
      const deliverImage = receive ?? deliver.current
      deliverImage({
        prompt: request.prompt,
        seed: request.seed,
        blob,
        id: crypto.randomUUID(),
        src: URL.createObjectURL(blob),
        width,
        height,
        model: name,
        title: 'Your generation',
        alt: request.prompt,
      })
    } catch (e) {
      setResident(false)
      if (!run.signal.aborted) gpuError(e)
      setError(
        run.signal.aborted
          ? 'Generation stopped. Your last image is still available.'
          : (e instanceof Error
              ? e.message
              : 'Could not generate. Try again after closing other GPU applications.'
            ).slice(0, 450),
      )
      await engine.dispose().catch(() => {})
    } finally {
      controller.current = null
      setProgress(undefined)
      setStopping(false)
    }
  }
  function submit() {
    const parsed = seedValue(seed)
    if (!prompt.trim()) {
      setError('Write a prompt first.')
      return
    }
    if (parsed === undefined) {
      setError('Use a whole number from 0 to 4294967295 for the seed.')
      return
    }
    if (device !== 'ready' || !engine || controller.current || loading) return
    setError('')
    const next = { prompt: prompt.trim(), seed: parsed, size }
    if (resident) void start(next)
    else setJob(next)
  }
  return {
    device,
    checked,
    gpuError,
    reason,
    model: engine?.MODEL,
    seed,
    size,
    setSize,
    prompt,
    suggestion,
    resident,
    loading,
    error,
    job,
    progress,
    stopping,
    setSeed,
    setPrompt,
    edit,
    free,
    submit,
    runStudio: start,
    cacheMessage,
    clearCache,
    check: () => {
      if (resident || device === 'checking' || controller.current || loading) return
      setJob(undefined)
      setError('')
      setRetry((r) => r + 1)
    },
    abort: () => {
      if (controller.current) {
        setStopping(true)
        controller.current.abort()
      }
    },
    confirm: () => {
      if (job) void start(job)
    },
    decline: () => setJob(undefined),
  }
}
export type GeneratorState = ReturnType<typeof useGenerator>
