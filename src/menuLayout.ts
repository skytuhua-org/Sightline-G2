import {
  ImageContainerProperty, ListContainerProperty, ListItemContainerProperty, TextContainerProperty
} from '@evenrealities/even_hub_sdk'
import { canvas, png } from './display.ts'
import type { MenuPage, Panel } from './menu.ts'

export const heading = new ImageContainerProperty({
  containerID: 1, containerName: 'heading', zOrderIndex: 1,
  xPosition: 16, yPosition: 20, width: 252, height: 108
})

// The heading is the only bitmap on a menu. Native rows are usable while it arrives.
export async function headingBytes({ label, title, scale }: Panel) {
  const ctx = canvas(heading.width, heading.height).getContext('2d')!
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, 252, 108)
  ctx.lineWidth = 4
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'white'
  ctx.stroke(new Path2D('M3 20 L10 6 M10 26 L22 2 M19 26 L31 2 M29 22 L35 10'))
  ctx.fillStyle = '#ddd'
  ctx.font = 'bold 21px "Inter Variable", sans-serif'
  ctx.fillText(label.toUpperCase(), 48, 22, 202)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 48px "Inter Variable", sans-serif'
  ctx.fillText(title, 0, 81, 250)
  const steps = scale?.count ?? 1
  const width = Math.floor((252 + 6) / steps)
  for (let i = 0; i < steps; i++) {
    const active = i === scale?.index
    ctx.fillStyle = active ? 'white' : '#777'
    ctx.fillRect(i * width, active ? 98 : 102, width - 6, active ? 10 : 2)
  }
  // Four shades retain smooth edges without encoding full-color antialiasing.
  const pixels = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  const rgba = pixels.data
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = rgba[i + 1] = rgba[i + 2] = Math.round(rgba[i] / 85) * 85
  }
  ctx.putImageData(pixels, 0, 0)
  return new Uint8Array(await (await png(ctx.canvas)).arrayBuffer())
}

// Keep user-supplied account / holding names on one native list line.
function fitItem(label: string) {
  const line = label.replace(/\s+/g, ' ').trim()
  return line.length > 25 ? line.slice(0, 24) + '…' : line
}

export function listLayout({ panel, items }: MenuPage, withImage = true) {
  const textObject: TextContainerProperty[] = []
  function text(content: string, x: number, y: number, width: number, color = 4) {
    const id = textObject.length + 3
    textObject.push(new TextContainerProperty({
      containerID: id, containerName: 'info' + id, zOrderIndex: id, content,
      xPosition: x, yPosition: y, width, height: 32, isEventCapture: 0, textColor: color
    }))
  }
  if (!withImage) {
    text(panel.label.toUpperCase(), 16, 24, 252, 3)
    text(panel.title, 16, 68, 252)
  }
  panel.rows.forEach(([key, value], index) => {
    const y = 152 + index * 40
    text(key, 16, y, value ? 114 : 252, value ? 3 : 4)
    if (value) text(value, 132, y, 148)
  })
  const imageObject = withImage ? [heading] : []
  return {
    containerTotalNum: textObject.length + imageObject.length + 1, imageObject, textObject,
    listObject: [new ListContainerProperty({
      containerID: 2, containerName: 'menu', zOrderIndex: 2,
      xPosition: 292, yPosition: 24, width: 272, height: 240, isEventCapture: 1,
      itemContainer: new ListItemContainerProperty({
        itemCount: items.length, itemWidth: 268, isItemSelectBorderEn: 1, itemName: items.map(fitItem)
      })
    })]
  }
}
