/*
 * Editor – the live GLSL editor: auto-indent, tab handling, number nudging and
 * error highlighting on top of a plain <textarea>. Compiler output is always
 * rendered as text, never as HTML.
 */
export class Editor {
  constructor(textarea, errorfield, errorindicator) {
    this.textarea = textarea
    this.errorfield = errorfield
    this.errorindicator = errorindicator
    // Hooks set by the app: compile now, close the editor, a number was nudged.
    this.onRun = null
    this.onEscape = null
    this.onNudge = null
    textarea.addEventListener('keydown', this.handleKeydown.bind(this))
    textarea.addEventListener('scroll', this.handleScroll.bind(this))
  }
  get hidden() { return this.textarea.classList.contains('hidden') }
  set hidden(value) { value ? this.#hide() : this.#show() }
  get text() { return this.textarea.value }
  set text(value) { this.textarea.value = value }
  get scrollTop() { return this.textarea.scrollTop }
  set scrollTop(value) { this.textarea.scrollTop = value }
  setError(message) {
    // textContent, never innerHTML: the log can echo text from shaders arriving via links.
    this.errorfield.textContent = message
    this.errorfield.classList.add('opaque')
    const match = message.match(/ERROR: \d+:(\d+):/)
    const lineNumber = match ? parseInt(match[1]) : 0
    const overlay = document.createElement('pre')

    overlay.classList.add('overlay')
    overlay.textContent = '\n'.repeat(lineNumber)

    document.body.appendChild(overlay)

    const offsetTop = parseInt(getComputedStyle(overlay).height)

    this.errorindicator.style.setProperty('--top', offsetTop + 'px')
    this.errorindicator.style.visibility = 'visible'

    document.body.removeChild(overlay)
  }
  clearError() {
    this.errorfield.textContent = ''
    this.errorfield.classList.remove('opaque')
    this.errorfield.blur()
    this.errorindicator.style.visibility = 'hidden'
  }
  focus() {
    this.textarea.focus()
  }
  #hide() {
    // Release focus right away. Waiting for the browser to do it after display:none leaves a
    // moment in which the next shortcut would still be typed into the hidden editor.
    if (document.activeElement === this.textarea) this.textarea.blur()
    for (const el of [this.errorindicator, this.errorfield, this.textarea]) {
      el.classList.add('hidden')
    }
  }
  #show() {
    for (const el of [this.errorindicator, this.errorfield, this.textarea]) {
      el.classList.remove('hidden')
    }
    this.focus()
  }
  handleScroll() {
    this.errorindicator.style.setProperty('--scroll-top', `${this.textarea.scrollTop}px`)
  }
  handleKeydown(event) {
    const mod = event.ctrlKey || event.metaKey
    if (event.key === "Enter" && mod) {
      event.preventDefault()
      if (this.onRun) this.onRun()
    } else if (event.key === "Escape") {
      event.preventDefault()
      if (this.onEscape) this.onEscape()
    } else if (event.altKey && !mod && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault()
      this.nudge(event.key === "ArrowUp" ? 1 : -1, event.shiftKey)
    } else if (event.key === "Tab") {
      event.preventDefault()
      this.handleTabKey(event.shiftKey)
    } else if (event.key === "Enter") {
      event.preventDefault()
      this.handleEnterKey()
    }
  }
  /**
   * Find the numeric literal under `caret` and step it by one unit of its last
   * decimal place (x10 with `big`). Like the sliders in glslEditor, but with
   * the keyboard: 0.205 -> 0.206, 33 -> 34, .5 -> .6.
   * @returns {{start:number, end:number, text:string}|null} the replacement range, or null
   */
  static nudgeNumber(text, caret, direction, big = false) {
    const lineStart = text.lastIndexOf('\n', caret - 1) + 1
    let lineEnd = text.indexOf('\n', caret)
    if (lineEnd === -1) lineEnd = text.length
    const line = text.slice(lineStart, lineEnd)
    const column = caret - lineStart

    // Not part of an identifier (vec3, T10), a swizzle/field (.x2), or an exponent (1e-3).
    const literal = /(?<![\w.])(?<![eE][+-])(\d+\.?\d*|\.\d+)(?![\w.])/g
    for (const m of line.matchAll(literal)) {
      const from = m.index
      const to = from + m[0].length
      if (column < from || column > to) continue

      // A leading minus belongs to the number when it is a sign, not a binary operator.
      let start = from
      let negative = false
      if (line[from - 1] === '-') {
        const prev = line.slice(0, from - 1).trimEnd().slice(-1)
        if (prev === '' || !/[\w)\].]/.test(prev)) {
          negative = true
          start = from - 1
        }
      }
      const decimals = m[0].includes('.') ? m[0].split('.')[1].length : 0
      const step = Math.pow(10, -decimals) * (big ? 10 : 1)
      let value = Number((parseFloat(m[0]) * (negative ? -1 : 1) + direction * step).toFixed(decimals))
      if (value === 0) value = 0 // no "-0"

      let body = Math.abs(value).toFixed(decimals)
      if (decimals === 0 && m[0].endsWith('.')) body += '.' // keep the "2." style
      if (m[0].startsWith('.') && Math.abs(value) < 1) body = body.replace(/^0/, '') // keep the ".5" style
      let out = (value < 0 ? '-' : '') + body
      // "x-1." nudged below zero must not become "x--1." (a decrement operator).
      if (value < 0 && !negative && /[-+]/.test(line[from - 1] || '')) out = ' ' + out
      return { start: lineStart + start, end: lineStart + to, text: out }
    }
    return null
  }
  nudge(direction, big) {
    const editor = this.textarea
    const hit = Editor.nudgeNumber(editor.value, editor.selectionStart, direction, big)
    if (!hit) return
    editor.setSelectionRange(hit.start, hit.end)
    if (!document.execCommand('insertText', false, hit.text)) {
      editor.setRangeText(hit.text, hit.start, hit.end, 'end')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    }
    // Keep the number selected so the next press continues from it.
    editor.setSelectionRange(hit.start, hit.start + hit.text.length)
    if (this.onNudge) this.onNudge()
  }
  handleTabKey(shiftPressed) {
    if (this.#getSelectedText() !== "") {
      if (shiftPressed) {
        this.#unindentSelectedText()
        return
      }
      this.#indentSelectedText()
    } else {
      this.#indentAtCursor()
    }
  }
  #getSelectedText() {
    const editor = this.textarea
    const start = editor.selectionStart
    const end = editor.selectionEnd
    return editor.value.substring(start, end)
  }
  #indentAtCursor() {
    const editor = this.textarea
    const cursorPos = editor.selectionStart

    document.execCommand('insertText', false, '\t')
    editor.selectionStart = editor.selectionEnd = cursorPos + 1
  }
  #indentSelectedText() {
    const editor = this.textarea
    const cursorPos = editor.selectionStart
    const selectedText = this.#getSelectedText()
    const lines = selectedText.split('\n')
    const indentedText = lines.map(line => '\t' + line).join('\n')

    document.execCommand('insertText', false, indentedText)
    editor.selectionStart = cursorPos
  }
  #unindentSelectedText() {
    const editor = this.textarea
    const cursorPos = editor.selectionStart
    const selectedText = this.#getSelectedText()
    const lines = selectedText.split('\n')
    const indentedText = lines.map(line => line.replace(/^\t/, '').replace(/^ /, '')).join('\n')

    document.execCommand('insertText', false, indentedText)
    editor.selectionStart = cursorPos
  }
  handleEnterKey() {
    const editor = this.textarea
    const visibleTop = editor.scrollTop
    const cursorPosition = editor.selectionStart

    let start = cursorPosition - 1
    while (start >= 0 && editor.value[start] !== '\n') {
      start--
    }

    let newLine = ''
    while (start < cursorPosition - 1 && (editor.value[start + 1] === ' ' || editor.value[start + 1] === '\t')) {
      newLine += editor.value[start + 1]
      start++
    }

    document.execCommand('insertText', false, '\n' + newLine)
    editor.selectionStart = editor.selectionEnd = cursorPosition + 1 + newLine.length
    editor.scrollTop = visibleTop // Prevent the editor from scrolling
    const lineHeight = editor.scrollHeight / editor.value.split('\n').length
    const line = editor.value.substring(0, cursorPosition).split('\n').length

    // Do the actual layout calculation in order to get the correct scroll position
    const visibleBottom = editor.scrollTop + editor.clientHeight
    const lineTop = lineHeight * (line - 1)
    const lineBottom = lineHeight * (line + 2)

    // If the cursor is outside the visible range, scroll the editor
    if (lineTop < visibleTop) editor.scrollTop = lineTop
    if (lineBottom > visibleBottom) editor.scrollTop = lineBottom - editor.clientHeight
  }
}
