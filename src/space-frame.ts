// Static Spaces cannot set an arbitrary HTTP frame-ancestors policy. Only
// allow the Hub itself as the sole parent, with no unrelated outer frame.
// Other releases rely on the hosting policy, including Netlify's self-only CSP.
export function allowSpaceShell() {
  if (location.origin !== 'https://sourav-das-modiff.static.hf.space' && location.origin !== 'http://127.0.0.1:4963')
    return true
  if (self === top) return true
  const chain = location.ancestorOrigins
  return parent === top && chain?.length === 1 && chain[0] === 'https://huggingface.co'
}
