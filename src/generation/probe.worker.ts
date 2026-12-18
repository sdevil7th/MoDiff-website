import { checkDevice } from './device.ts'

self.onmessage = async () => {
  self.postMessage(await checkDevice({ compute: true }))
}
