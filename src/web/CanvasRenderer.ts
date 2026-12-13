import type { DrawCommand } from '../core/DrawCommand.ts'

const colors = new Map<number,string>()
function css(argb: number) {
  if (!colors.has(argb)) colors.set(argb,'#'+((argb & 0xffffff)*256+(argb>>>24)).toString(16).padStart(8,'0'))
  return colors.get(argb)!
}
export function renderer(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  let dpr = 1
  const snap = (x: number) => Math.round(x*dpr)/dpr
  return {
    resize(w: number,h: number) {
      dpr = window.devicePixelRatio || 1
      canvas.width = Math.round(w*dpr)
      canvas.height = Math.round(h*dpr)
      ctx.setTransform(dpr,0,0,dpr,0,0)
    },
    paint(commands: DrawCommand[]) {
      ctx.clearRect(0,0,canvas.width/dpr,canvas.height/dpr)
      for (const c of commands) {
        const color = css(c.color)
        if (c.kind === 'line') {
          const weight = Math.max(1,Math.round(c.width*dpr))
          const edge = weight%2 ? 0.5/dpr : 0
          ctx.strokeStyle = color
          ctx.lineWidth = weight/dpr
          ctx.beginPath()
          ctx.moveTo(snap(c.x)+edge,snap(c.y)+edge)
          ctx.lineTo(snap(c.x2)+edge,snap(c.y2)+edge)
          ctx.stroke()
          continue
        }
        ctx.fillStyle = color
        switch(c.kind) {
          case 'rect':
            if (c.radius) {
              ctx.beginPath()
              ctx.roundRect(c.x,c.y,c.w,c.h,c.radius)
              ctx.fill()
            } else ctx.fillRect(snap(c.x),snap(c.y),Math.max(1/dpr,snap(c.w)),Math.max(1/dpr,snap(c.h)))
            break
          case 'circle':
            ctx.beginPath()
            ctx.arc(c.x,c.y,c.radius,0,Math.PI*2)
            ctx.fill()
            break
          case 'text':
            ctx.font = c.size+'px "SFMono-Regular", Consolas, monospace'
            ctx.textAlign = c.align
            ctx.textBaseline = c.baseline
            ctx.fillText(c.text,c.x,c.y)
        }
      }
    }
  }
}
