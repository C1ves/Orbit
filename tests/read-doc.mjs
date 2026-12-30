// Awareness labels belong to a viewport, never to shared document text.
export const readDoc = (page) =>
  page.locator('.cm-line').evaluateAll((lines) =>
    lines
      .map((line) => {
        const copy = line.cloneNode(true)
        copy.querySelectorAll('.cm-ySelectionCaret,.cm-widgetBuffer').forEach((node) => node.remove())
        return copy.textContent
      })
      .join('\n'),
  )
