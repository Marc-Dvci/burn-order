import type { Pack } from './core/pack'
import { compare, type Query } from './core/turns'

let pack: Pack
self.onmessage = ({ data }: MessageEvent<{ pack?: Pack; query?: Query }>) => {
  if (data.pack) pack = data.pack
  if (data.query) self.postMessage({ result: compare(pack, data.query) })
}
