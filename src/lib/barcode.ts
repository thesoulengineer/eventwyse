import 'server-only'
import { toSVG } from 'bwip-js/node'

/** Code 128 SVG of a ticket token (what the scanners read). */
export function barcodeSvg(token: string): string {
  return toSVG({ bcid: 'code128', text: token, height: 14, includetext: false, paddingwidth: 0, paddingheight: 0 })
}
