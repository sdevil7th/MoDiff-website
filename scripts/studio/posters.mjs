// Best effort only. No network, input media, videos or large copies of the Dataset.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import lock from '../gallery-lock.json' with { type: 'json' }

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const approvedLedger = '6e4086cb431eb94baf7c3dd108de2e91abc7d925a1381661b09a5e7ec8979809'

function localFile(file, limit) {
  if (!existsSync(file) || realpathSync.native(file) !== file) return
  const info = statSync(file)
  if (info.isFile() && info.size <= limit) return readFileSync(file)
}

export async function preparePosters(root, write) {
  const source = JSON.parse(
    readFileSync(resolve(root, 'public/studio/assets/template-asset-source.v1.json'), 'utf8'),
  )
  if (source.revision !== lock.revision || source.repoId !== lock.dataset || source.assetSetId !== lock.assetSetId)
    throw new Error('Studio and gallery use different Dataset releases.')
  const directory = resolve(root, '../MoDiff-client')
  const published = 'https://huggingface.co/datasets/' + source.repoId + '/blob/' + source.revision + '/'
  const credits = [
    'MoDiff Studio · AI-generated template previews',
    'Local thumbnails were resized and encoded as WebP. Source and model terms follow.',
    'Creative Commons Attribution 4.0 · https://creativecommons.org/licenses/by/4.0/',
    'Apache License 2.0 · /studio/LICENSE',
    'Additional website examples · /gallery/credits.txt',
  ]
  const posters = {}
  for (const asset of lock.assets) {
    if (existsSync(resolve(root, 'public/gallery', asset.id + '-preview.webp')))
      posters[asset.path.slice('template-gallery/'.length)] = '/gallery/' + asset.id + '-preview.webp'
  }

  // The paired client's complete, reviewed ledger includes the four assets
  // that were withheld from the published subset. Exclude those explicitly.
  const data = localFile(resolve(directory, 'config/template-asset-rights.v1.json'), 3_000_000)
    ?.toString('utf8')
    .replaceAll('\r\n', '\n')
  if (data && hash(data) === approvedLedger) {
    const ledger = JSON.parse(data)
    if (ledger.assetSetId !== source.completeAssetSetId) throw new Error('Different Studio catalog rights ledger')
    const entries = ledger.records.filter(
      (a) =>
        a.publishDecision === 'approved' &&
        ['Apache-2.0', 'CC-BY-4.0'].includes(a.assetLicense) &&
        !source.unavailableAssets.includes(a.path) &&
        /^template-gallery\/(?:(?:posters|showcases)\/)?[\w.-]+\.(?:png|jpg|webp)$/.test(a.path) &&
        !a.path.includes('..') &&
        !posters[a.path.slice('template-gallery/'.length)],
    )
    async function resize(asset) {
      const input = localFile(resolve(directory, 'public', asset.path), 16 * 1024 * 1024)
      if (!input || 'sha256:bytes:' + hash(input) !== asset.sha256) return
      const image = await sharp(input, { limitInputPixels: 16_777_216 })
        .resize(380, 380, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 74 })
        .toBuffer()
      const name = 'posters/' + hash(input) + '.webp'
      write(name, image)
      return { asset, name }
    }
    // Bound decoded image memory. Keep the mapping and attribution order stable.
    for (let at = 0; at < entries.length; at += 4) {
      for (const result of await Promise.all(entries.slice(at, at + 4).map(resize))) {
        if (!result) continue
        const { asset, name } = result
        posters[asset.path.slice('template-gallery/'.length)] = '/studio/' + name
        credits.push(
          '',
          name,
          published + asset.path,
          asset.creatorOrRightsholder,
          asset.assetLicense,
          ...asset.requiredAttribution,
          ...asset.modelTerms,
        )
      }
    }
  }
  write('posters/credits.txt', credits.join('\n') + '\n')
  return posters
}
