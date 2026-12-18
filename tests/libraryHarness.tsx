import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { Library, useLibrary, SaveToLibrary, EditImage } from '../src/library'
import type { Picture } from '../src/core'
import '../src/style.css'

// The four quadrants and one transparent corner make crop, rotation, alpha
// preservation and mirroring observable without downloading a model.
async function source(): Promise<Picture> {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 320
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'red'
  ctx.fillRect(0, 0, 320, 160)
  ctx.fillStyle = 'lime'
  ctx.fillRect(320, 0, 320, 160)
  ctx.fillStyle = 'blue'
  ctx.fillRect(0, 160, 320, 160)
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((file) => resolve(file!)))
  return {
    id: 'fixture',
    prompt: 'Original prompt',
    alt: 'Fixture image',
    title: 'Original picture',
    model: 'Fixture',
    width: 640,
    height: 320,
    seed: 0,
    src: URL.createObjectURL(blob),
    blob,
  }
}
function Harness({ original }: { original: Picture }) {
  const [selected, setSelected] = useState(original)
  const [sent, setSent] = useState<number>()
  const library = useLibrary()
  return (
    <div className="app">
      <div className="controls">
        <img alt="Current picture" src={selected.src} width="48" />
        <span id="draft">{selected.prompt}</span>
        <button onClick={() => library.remember(original)}>New result</button>
        <SaveToLibrary library={library} picture={selected} />
        <EditImage
          picture={selected}
          onApply={(next) => {
            setSelected(next)
            library.remember(next)
          }}
        />
      </div>
      <span id="sent">{sent}</span>
      <Library library={library} onOpen={setSelected} onStudio={(p) => setSent(p.blob?.size)} />
    </div>
  )
}

source().then((original) => createRoot(document.getElementById('root')!).render(<Harness original={original} />))
