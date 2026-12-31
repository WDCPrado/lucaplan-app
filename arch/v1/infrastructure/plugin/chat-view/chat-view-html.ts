import { LOGO_PATH } from "../../../../../lib/logo.ts"

export const CHAT_VIEW_URI = "ui://lucaplan/vista-2.html"
export const CHAT_VIEW_URIS = [CHAT_VIEW_URI, "ui://lucaplan/vista-1.html"]
export const CHAT_VIEW_MIME = "text/html;profile=mcp-app"

const STYLE = String.raw`
:root{--card:#FFFFFF;--foreground:#101A32;--ink-2:#34415D;--ink-3:#52607A;--track:#DFE5F1;--border:#DCE2EF;--primary:#224ADF;--hero:#224ADF;--destructive:#B62C36;--spent-high:#D3273A;--success:#08704F;--warning-bar:#E0A000;--committed:#A9460C;--committed-bar:#EE6C10;color-scheme:light}
:root.dark{--card:#121C31;--foreground:#F0F4FF;--ink-2:#CAD4ED;--ink-3:#A3B1CE;--track:#2A3A56;--border:#293753;--primary:#96B5FF;--hero:#1B315F;--destructive:#FF939B;--spent-high:#F87171;--success:#68DFB2;--warning-bar:#F2CB57;--committed:#FB923C;--committed-bar:#FB923C;color-scheme:dark}
.hero{--foreground:#FFFFFF;--ink-2:#E8EDFF;--ink-3:#D6E0FF;--track:#17319C;--day-spent:#96B5FF;--remaining:#68DFB2;--committed-bar:#FF9F4A;--spent-high:#FF7583;--pace:#FFC48A;--ring:#FFFFFF}
.dark .hero{--track:#101F40}
*{box-sizing:border-box;margin:0}
html,body{background:transparent}
body{padding:1px;color:var(--foreground);font:400 15px/22px "Plus Jakarta Sans",ui-sans-serif,system-ui,sans-serif;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
.view{container-type:inline-size;overflow:hidden;border:1px solid var(--border);border-radius:16px;background:var(--card)}
.hero{padding:20px 16px 16px;background:var(--hero);color:var(--foreground)}
.hero .label,.hero .note{font-size:14px;line-height:20px;color:var(--ink-2);overflow-wrap:anywhere}
.big{margin:4px 0;font:600 clamp(28px,12.5cqi,44px)/1.1 "Bricolage Grotesque",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.03em;white-space:nowrap}
.tip{min-height:20px;margin-top:16px;font-size:14px;line-height:20px;font-weight:600}
.days{position:relative;display:flex;align-items:flex-end;gap:3px;height:112px;margin-top:8px;padding-right:18px;border-radius:4px}
.days i{position:relative;flex:1;min-height:3px;background:var(--day-spent);transform:skewX(-10deg);transform-origin:bottom}
.days i.free{background:var(--remaining)}
.days i.on{background:var(--foreground)}
.days i.cut::after{content:"";position:absolute;inset:14px 0 auto;height:4px;background:var(--hero)}
.days .pace{position:absolute;left:0;right:0;border-top:1px dashed var(--pace);pointer-events:none}
.days input{position:absolute;inset:0 18px 0 0;width:calc(100% - 18px);height:100%;margin:0;opacity:0;cursor:pointer;touch-action:pan-y}
.days:has(input:focus-visible){outline:2px solid var(--ring);outline-offset:4px}
.axis{display:flex;justify-content:space-between;gap:8px;margin-top:6px;font-size:12px;line-height:16px;color:var(--ink-3)}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:8px 12px;margin-top:16px}
.facts dt{font-size:12px;line-height:16px;color:var(--ink-3)}
.facts dd{font-weight:600;overflow-wrap:anywhere}
.title{padding:20px 16px 0;font-size:20px;line-height:28px}
.title+.hero,.subtitle+.hero{margin-top:16px}
.subtitle{padding:2px 16px 0;font-size:14px;line-height:20px;color:var(--ink-3)}
.hero h2.label{font-family:"Plus Jakarta Sans",ui-sans-serif,system-ui,sans-serif;font-weight:400;letter-spacing:0}
.figure{--hero:var(--card);--day-spent:var(--primary);--remaining:var(--success);--pace:var(--committed);--ring:var(--primary)}
.figure .big{font-size:clamp(26px,9cqi,34px)}
.figure .note{font-size:14px;line-height:20px;color:var(--ink-3)}
.figure .bar{margin-top:14px}
.figure .steps{margin-top:14px}
.figure .columns i,.figure .steps .paid{background:var(--day-spent)}
.body{display:grid;gap:32px;padding:20px 16px 24px}
.body>*{min-width:0}
.head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 12px;margin-bottom:14px}
h1,h2{font:600 17px/24px "Bricolage Grotesque",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.01em;overflow-wrap:anywhere}
.head span,.more,.empty,.message{font-size:14px;line-height:20px;color:var(--ink-3)}
.more{margin-top:14px}
ul{display:grid;gap:14px;padding:0;list-style:none}
.head+.bar{margin-bottom:20px}
.row{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.row>:first-child{min-width:0;overflow-wrap:anywhere}
.row>:last-child{flex:none;max-width:60%;text-align:right;font-weight:600}
.detail{margin-top:4px;font-size:13px;line-height:18px;color:var(--ink-3)}
.bad{color:var(--destructive)!important}.good{color:var(--success)!important}.wait{color:var(--committed)!important}
.bar{display:flex;height:8px;margin:7px 3px 0;overflow:hidden;background:var(--track);transform:skewX(-14deg)}
.hero .bar{height:14px;margin-top:20px}
.bar i{height:100%}
.bar i+i{border-left:2px solid var(--gap,var(--card))}
.hero{--gap:var(--hero)}
.key{display:inline-block;width:12px;height:8px;margin-right:6px;transform:skewX(-14deg)}
.low{background:var(--success)}.mid{background:var(--warning-bar)}.high,.over{background:var(--spent-high)}.committed{background:var(--committed-bar)}
.spent{background:var(--day-spent)}.free{background:var(--remaining)}.buy{background:var(--foreground)}.accent{background:var(--primary)}
.bar .committed:not(:first-child){margin-left:auto}
.hero .bar .committed:not(:first-child),.figure .bar .committed:not(:first-child){margin-left:0}
.steps{display:flex;gap:3px;height:8px;margin:7px 3px 0}
.steps i{flex:1;background:var(--track);transform:skewX(-14deg)}
.steps .paid{background:var(--ink-2)}.steps .due{background:var(--committed-bar)}
.hero .steps{height:28px;margin-top:20px}
.hero .steps .paid{background:var(--day-spent)}
.steps.many{gap:1px}
.columns{display:flex;align-items:flex-end;gap:6px;margin-top:20px}
.columns div{flex:1;min-width:0;text-align:center;font-size:12px;line-height:16px;overflow-wrap:anywhere}
.columns i{display:block;width:70%;max-width:44px;min-height:3px;margin:4px auto 6px;background:var(--committed-bar);transform:skewX(-10deg);transform-origin:bottom}
.hero .columns i{background:var(--day-spent)}
.columns span{display:block;color:var(--ink-3)}
.compare{display:grid;gap:3px;margin:7px 3px 0}
.compare i,.legend i{display:block;height:7px;transform:skewX(-14deg)}
.before{background:var(--ink-3);opacity:.7}.now{background:var(--primary)}
.legend{display:flex;gap:16px;margin:-6px 0 14px;font-size:13px;line-height:18px;color:var(--ink-3)}
.legend span{display:flex;align-items:center;gap:6px}.legend i{width:14px}
.cards{display:grid;gap:12px}
.account{position:relative;display:flex;flex-direction:column;justify-content:space-between;gap:12px;min-height:124px;overflow:hidden;padding:14px 16px;border-radius:12px;color:#FFFFFF}
.account small{display:block;font-size:13px;line-height:18px}
.account b{font-weight:600}
.account .value{display:block;font:600 22px/28px "Bricolage Grotesque",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.02em}
.account svg{position:absolute;right:12px;bottom:10px;width:52px;opacity:.14;fill:#FFFFFF}
.foot{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:0 16px;border-top:1px solid var(--border);font-size:13px;color:var(--ink-3)}
.foot span{display:flex;align-items:center;gap:8px}
.foot svg{width:18px;fill:var(--primary)}
.foot button{min-height:44px;padding:0;border:0;background:none;color:var(--primary);font:600 14px/20px "Plus Jakarta Sans",ui-sans-serif,system-ui,sans-serif;cursor:pointer}
.foot button:focus-visible{outline:2px solid var(--primary);outline-offset:-4px}
.message{padding:20px 16px;white-space:pre-line}
.up{animation:up .5s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i)*16ms)}
.grow{animation:grow .7s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i)*60ms + 120ms)}
.in{animation:in .4s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i)*60ms)}
@keyframes up{from{transform:skewX(-10deg) scaleY(0)}}
@keyframes grow{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0)}}
@keyframes in{from{opacity:0;transform:translateY(8px)}}
@container (min-width:560px){
.hero{padding:24px 24px 20px}
.body{padding:24px}
.body.two{grid-template-columns:1fr 1fr;gap:32px 40px}
.body>.wide{grid-column:1/-1}
.title{padding:24px 24px 0}
.subtitle{padding:2px 24px 0}
.cards{grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}
.days{gap:5px}
.figure:not(.wide) .days{gap:2px}
.foot{padding:0 24px}
}
@media (prefers-reduced-motion:reduce){.up,.grow,.in{animation:none}}
`

const SCRIPT = String.raw`
const root = document.getElementById("view")
const reduced = matchMedia("(prefers-reduced-motion:reduce)")
const el = (tag, className, ...children) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...children.filter((c) => c || c === 0))
  return node
}
const indexed = (node, i) => (node.style.setProperty("--i", i), node)
const logo = () => document.getElementById("logo").content.firstElementChild.cloneNode(true)
const described = (node, label) => (node.setAttribute("role", "img"), node.setAttribute("aria-label", label), node)

function bar(segments, i = 0) {
  const node = el("div", "bar")
  node.setAttribute("aria-hidden", "true")
  segments.forEach((s, k) => {
    if (s.share <= 0) return
    const part = indexed(el("i", s.tone + " grow"), i + k * 3)
    part.style.width = s.share + "%"
    node.append(part)
  })
  return node
}
function steps({ paid, due, total }) {
  const node = el("div", total > 24 ? "steps many" : "steps")
  for (let k = 0; k < total; k++)
    node.append(indexed(el("i", (k < paid ? "paid " : k < paid + due ? "due " : "") + "grow"), Math.min(k, 24) / 2))
  return described(node, paid + " de " + total + " cuotas pagadas" + (due ? ", " + due + " por pagar ahora" : ""))
}
function columns(list) {
  return el("div", "columns", ...list.map((c, i) => {
    const shape = indexed(el("i", "up"), i * 4)
    shape.style.height = Math.round(c.share * 0.8) + "px"
    return el("div", "", (list.length > 4 && c.short) || c.value, shape, el("span", "", c.label))
  }))
}
function days(chart) {
  const tip = el("p", "tip")
  const bars = chart.bars.map((b, i) => {
    const node = indexed(el("i", "up" + (b.free ? " free" : "") + (b.cut ? " cut" : "")), i)
    node.style.height = Math.max(b.share, 2) + "%"
    return node
  })
  const pace = el("span", "pace")
  pace.style.bottom = chart.pace + "%"
  const free = chart.bars.filter((b) => b.free).length
  const showsPace = chart.pace > 0 && free < bars.length
  pace.style.right = "calc(18px + (100% - 18px) * " + free / bars.length + ")"
  const input = el("input")
  Object.assign(input, { type: "range", min: 1, max: bars.length, value: Math.max(chart.selected, 0) + 1 })
  input.setAttribute("aria-label", "Día del período")
  const pick = () => {
    const selected = Number(input.value) - 1
    bars.forEach((b, i) => b.classList.toggle("on", i === selected))
    tip.textContent = chart.bars[selected].tip
    input.setAttribute("aria-valuetext", chart.bars[selected].tip)
  }
  input.addEventListener("input", pick)
  pick()
  return [
    tip,
    el("div", "days", ...bars, showsPace ? pace : null, input),
    el("div", "axis", el("span", "", chart.start), showsPace ? el("span", "", "Línea: ritmo parejo") : null, el("span", "", chart.end)),
  ]
}
function countUp(node, amount) {
  node.textContent = amount.text
  if (reduced.matches || !amount.value) return
  const digits = amount.currency === "USD" ? 2 : 0
  const format = new Intl.NumberFormat("es-CL", { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const sign = (amount.value < 0 ? "-" : "") + (amount.currency === "USD" ? "US$" : "$")
  described(node, amount.text)
  let start
  const frame = (time) => {
    start ??= time
    const part = Math.min(1, (time - start) / 700)
    node.textContent = part < 1 ? sign + format.format(Math.abs(amount.value) * (1 - (1 - part) ** 3)) : amount.text
    if (part < 1) return requestAnimationFrame(frame)
    node.removeAttribute("role")
    node.removeAttribute("aria-label")
  }
  requestAnimationFrame(frame)
}
function hero(piece, inner, titled) {
  const big = el("p", "big")
  countUp(big, piece.amount)
  return el("section", inner ? "figure" : "hero",
    el(inner || titled ? "h2" : "p", inner ? "" : "label", piece.label), big,
    piece.note && el("p", "note", piece.note),
    ...(piece.days ? days(piece.days) : []),
    piece.bar && bar(piece.bar),
    piece.steps && steps(piece.steps),
    piece.columns?.length ? columns(piece.columns) : null,
    piece.facts.length ? el("dl", "facts", ...piece.facts.map((f) => el("div", "", el("dt", "", f.tone && el("i", "key " + f.tone), f.label), el("dd", "", f.value)))) : null
  )
}
function row(r, i) {
  const compare = r.compare && el("div", "compare", ...["before", "now"].map((key) => {
    const line = indexed(el("i", key + " grow"), i)
    line.style.width = r.compare[key] + "%"
    return line
  }))
  const detailTone = !r.bar && !r.compare ? r.tone : ""
  const valueTone = r.bar || r.compare ? r.tone : ""
  return indexed(el("li", "in",
    el("div", "row", el("span", "", r.name), el("span", valueTone, r.value)),
    r.bar && bar(r.bar, i),
    compare,
    r.detail && el("p", ("detail " + (detailTone || "")).trim(), r.detail),
    r.steps && steps(r.steps)
  ), i)
}
const head = (piece) => el("div", "head", el("h2", "", piece.title), piece.note && el("span", "", piece.note))
function section(piece) {
  const bare = !piece.rows.length && !piece.columns?.length
  return el("section", "", head(piece),
    !bare && piece.bar && bar(piece.bar),
    !bare && piece.legend && el("div", "legend",
      el("span", "", el("i", "before"), piece.legend[0]), el("span", "", el("i", "now"), piece.legend[1])),
    piece.rows.length ? el("ul", "", ...piece.rows.map(row)) : null,
    piece.columns?.length ? columns(piece.columns) : null,
    bare && el("p", "empty", piece.empty),
    piece.more && el("p", "more", piece.more)
  )
}
function cards(piece) {
  return el("section", "", head(piece),
    piece.cards.length ? el("div", "cards", ...piece.cards.map((c, i) => {
      const node = indexed(el("div", "account in", logo(),
        el("div", "", el("b", "", c.bank), el("small", "", c.type)),
        el("div", "", el("small", "", c.label), el("span", "value", c.value), c.detail && el("small", "", c.detail))
      ), i)
      node.style.background = c.background
      return node
    })) : el("p", "empty", piece.empty)
  )
}
let canOpenLinks = false
function foot() {
  const node = el("footer", "foot", el("span", "", logo(), "Luca Plan"))
  if (canOpenLinks) {
    const button = el("button", "", "Abrir Luca Plan")
    button.type = "button"
    button.addEventListener("click", () => request("ui/open-link", { url: document.documentElement.dataset.app }).catch(() => {}))
    node.append(button)
  }
  return node
}
const status = root.firstElementChild
const message = (text) => {
  if (!status.isConnected) root.replaceChildren(status)
  status.textContent = text
}
function show(result) {
  const view = result?.structuredContent?.result
  if (result?.isError || !Array.isArray(view?.pieces))
    return message("No pude mostrar esta pantalla. La respuesta sigue en el chat.")
  root.setAttribute("aria-label", view.title)
  const lead = view.pieces[0]?.kind === "hero" ? view.pieces[0] : null
  const rest = lead ? view.pieces.slice(1) : view.pieces
  const draw = (p) => p.kind === "hero" ? hero(p, true) : p.kind === "cards" ? cards(p) : section(p)
  const nodes = rest.map(draw)
  if (view.custom) {
    let left = true
    rest.forEach((p, i) => {
      const wide = p.kind === "cards" || (left && (!rest[i + 1] || rest[i + 1].kind === "cards"))
      if (wide) nodes[i].classList.add("wide")
      left = wide || !left
    })
  }
  root.replaceChildren(
    ...(view.heading ? [el("h1", "title", view.heading)] : []),
    ...(view.subheading ? [el("p", "subtitle", view.subheading)] : []),
    ...(lead ? [hero(lead, false, !!view.heading)] : []),
    ...(rest.length ? [el("div", rest.length > 1 ? "body two" : "body", ...nodes)] : []),
    ...(view.notice ? [el("p", "message", view.notice)] : []),
    foot()
  )
}

let nextId = 0
const waiting = new Map()
const send = (data) => parent.postMessage({ jsonrpc: "2.0", ...data }, "*")
const request = (method, params) => new Promise((resolve, reject) => {
  waiting.set(++nextId, { resolve, reject })
  send({ id: nextId, method, params })
})
const system = matchMedia("(prefers-color-scheme:dark)")
let theme
const paint = () => document.documentElement.classList.toggle("dark", theme ? theme === "dark" : system.matches)
const applyContext = (context) => { theme = context?.theme ?? theme; paint() }
system.addEventListener("change", paint)
paint()

addEventListener("message", ({ source, data }) => {
  if (source !== parent || data?.jsonrpc !== "2.0") return
  if (data.method === "ui/notifications/tool-result") show(data.params)
  else if (data.method === "ui/notifications/tool-cancelled") message("Se canceló la consulta")
  else if (data.method === "ui/notifications/host-context-changed") applyContext(data.params)
  else if (data.id !== undefined && data.method)
    send(data.method === "ui/resource-teardown" || data.method === "ping"
      ? { id: data.id, result: {} }
      : { id: data.id, error: { code: -32601, message: "Método no disponible" } })
  else if (waiting.has(data.id)) {
    const { resolve, reject } = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.error) reject(data.error)
    else resolve(data.result)
  }
})
let last = 0
new ResizeObserver(() => {
  const height = Math.ceil(document.body.getBoundingClientRect().height)
  if (!ready || height === last) return
  last = height
  send({ method: "ui/notifications/size-changed", params: { height } })
}).observe(document.body)
let ready = false
request("ui/initialize", {
  protocolVersion: "2026-01-26",
  appInfo: { name: "Luca Plan", version: "1.0.0" },
  appCapabilities: { availableDisplayModes: ["inline"] },
}).then((host) => {
  canOpenLinks = !!host?.hostCapabilities?.openLinks
  applyContext(host?.hostContext)
  ready = true
  send({ method: "ui/notifications/initialized" })
  last = Math.ceil(document.body.getBoundingClientRect().height)
  send({ method: "ui/notifications/size-changed", params: { height: last } })
}).catch(() => message("Este chat no pudo abrir la pantalla"))
`

const font = (origin: string, family: string, file: string) =>
  `@font-face{font-family:"${family}";src:url("${origin}/fonts/${file}.woff2") format("woff2");font-weight:200 800;font-display:swap}`

export function chatViewHtml(origin: string): string {
  return `<!DOCTYPE html>
<html lang="es" data-app="${origin}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Luca Plan</title>
<style>${font(origin, "Plus Jakarta Sans", "PlusJakartaSans")}${font(origin, "Bricolage Grotesque", "BricolageGrotesque")}${STYLE}</style>
</head>
<body>
<template id="logo"><svg viewBox="0 0 30 32" aria-hidden="true"><path d="${LOGO_PATH}"/></svg></template>
<main id="view" class="view"><p class="message" role="status">Calculando con tus datos…</p></main>
<script>${SCRIPT}</script>
</body>
</html>`
}

export function chatViewResource(origin: string, uri = CHAT_VIEW_URI) {
  return {
    uri,
    mimeType: CHAT_VIEW_MIME,
    text: chatViewHtml(origin),
    _meta: { ui: { csp: { resourceDomains: [origin] }, prefersBorder: false } },
  }
}
