import { ListContainerProperty, ListItemContainerProperty, TextContainerProperty } from '@evenrealities/even_hub_sdk'
import type { MenuPage } from './menu.ts'

export function listLayout({ panel, items }: MenuPage) {
  const textObject: TextContainerProperty[] = []
  function text(content: string, x: number, y: number, width: number, color = 4, height = 32, boxed = false) {
    const id = textObject.length + 1
    textObject.push(new TextContainerProperty({
      containerID: id, containerName: 'info' + id, zOrderIndex: id, content,
      xPosition: x, yPosition: y, width, height, textColor: color,
      isEventCapture: !items.length && id === 1 ? 1 : 0,
      ...(boxed ? { borderWidth: 1, borderColor: 6, borderRadius: 9, paddingLength: 8 } : {})
    }))
  }
  const listObject: ListContainerProperty[] = []
  if (!items.length) {
    // A non-scrolling header captures gestures. Each metric occupies its own cell.
    text(panel.label.toUpperCase() + '    /    ' + panel.title, 16, 8, 544)
    panel.rows.slice(0, 6).forEach(([key, value], i) => {
      text(key + '\n' + value, 16 + i % 2 * 280, 48 + Math.floor(i / 2) * 66, 268, 4, 60)
    })
    text(panel.footer || 'Tap for menu', 16, 250, 544, 3)
  } else {
    const wide = panel.wide
    if (wide) {
      text(panel.label.toUpperCase() + '    /    ' + panel.title, 16, 6, 544)
    } else {
      text(panel.label.toUpperCase(), 18, 22, 254, 3)
      text(panel.title, 16, 65, 252, 4, 50, true)
      panel.rows.forEach(([key, value], i) => {
        const y = 148 + i * 40
        text(key, 18, y, value ? 112 : 250, value ? 3 : 4)
        if (value) text(value, 132, y, 148)
      })
    }
    const width = wide ? 544 : 268
    const names = items.map(item => {
      const line = item.replace(/[\r\n\t]/g, ' ').trim()
      const max = wide ? 48 : 25
      return line.length > max ? line.slice(0, max - 1) + '…' : line
    })
    listObject.push(new ListContainerProperty({
      containerID: 9, containerName: 'menu', zOrderIndex: 9,
      xPosition: wide ? 16 : 292, yPosition: wide ? 42 : 24, width: width + 4, height: 240, isEventCapture: 1,
      itemContainer: new ListItemContainerProperty({
        itemCount: names.length, itemWidth: width, isItemSelectBorderEn: 1, itemName: names
      })
    }))
  }
  return { containerTotalNum: textObject.length + listObject.length, textObject, listObject }
}
