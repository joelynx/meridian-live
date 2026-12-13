export type Layer = 'base' | 'overlay'
type Paint = { layer: Layer; color: number; x: number; y: number }
export type DrawCommand = Paint & (
  | { kind: 'rect'; w: number; h: number; radius: number }
  | { kind: 'line'; x2: number; y2: number; width: number }
  | { kind: 'circle'; radius: number }
  | { kind: 'text'; text: string; size: number; align: 'left' | 'center' | 'right'; baseline: 'middle' }
)
export function pen(layer: Layer, out: DrawCommand[]) {
  function line(x: number, y: number, x2: number, y2: number, color: number, width = 1) {
    out.push({ kind: 'line', layer, x,y,x2,y2,color,width })
  }
  function dash(x: number,y: number,x2: number,y2: number,color: number, length = 4, space = 4) {
    const d = Math.hypot(x2-x,y2-y)
    for (let i = 0; i < d; i += length + space) {
      const j = Math.min(i + length, d)
      line(x+(x2-x)*i/d,y+(y2-y)*i/d,x+(x2-x)*j/d,y+(y2-y)*j/d,color)
    }
  }
  return { line, dash,
    rect(x: number, y: number, w: number, h: number, color: number, radius = 0) {
      out.push({ kind: 'rect',layer,x,y,w,h,color,radius })
    },
    dot(x: number,y: number,radius: number,color: number) {
      out.push({ kind: 'circle', layer,x,y,radius,color })
    },
    text(x: number,y: number,text: string,color: number,size = 11,align: 'left'|'right'|'center' = 'left') {
      out.push({ kind: 'text', layer,x,y,text,color,size,align,baseline:'middle' })
    }
  }
}
