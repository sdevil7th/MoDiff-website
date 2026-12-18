// Ship these rules in the static artifact and test the same policies in preview.
export const sharedHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
  'X-Robots-Tag': 'noindex',
}

export const pageHeaders = {
  ...sharedHeaders,
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://huggingface.co https://*.hf.co; media-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; object-src 'none'",
}

export const studioHeaders = {
  ...sharedHeaders,
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob: data:; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; object-src 'none'",
}

// Some hosts publish _headers as a file. Place the browser-supported rules
// before any script or external resource as well. Frame ancestry needs HTTP.
export const pageMeta =
  '<meta name="referrer" content="no-referrer">' +
  '<meta http-equiv="Content-Security-Policy" content="' +
  pageHeaders['Content-Security-Policy'].replace("; frame-ancestors 'self'", '') +
  '">'

export function staticHeaders() {
  const block = (pattern: string, headers: Record<string, string>) =>
    [pattern, ...Object.entries(headers).map(([name, value]) => '  ' + name + ': ' + value)].join('\n')
  return (
    block('/*', pageHeaders) +
    '\n\n' +
    block('/studio/*', { 'Content-Security-Policy': studioHeaders['Content-Security-Policy'] }) +
    '\n'
  )
}
