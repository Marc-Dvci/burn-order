import { Drafts } from './core/drafts'
import { libraryFrom } from './core/library'

// Today's league directory is independent of the current draft and its historical cutoff.
self.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
  try { self.postMessage(libraryFrom(await Drafts.read(data))) }
  catch { self.postMessage(null) }
}
