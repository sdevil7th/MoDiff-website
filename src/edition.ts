// Replaced by Vite in the main bundle and workers. The pinned editor gets
// the same literal during its isolated build. No URL or storage override.
declare const __MODIFF_INVITE__: boolean
export const INVITE = typeof __MODIFF_INVITE__ !== 'undefined' && __MODIFF_INVITE__
