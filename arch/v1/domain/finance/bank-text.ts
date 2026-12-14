// El mes al final de la glosa cambia en cada cobro. Los demás números pueden
// identificar el servicio (Seguro 360) o la cuota y se conservan.
function bankText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .trim()
    .replace(/\bCUOTA\W+(\d+)\s*\/\s*(\d+)$/, "CUOTA $1 DE $2")
    .replace(/\s(?:0[1-9]|1[0-2])\/(?:\d{2}|\d{4})$/, "")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/^CARGO /, "")
}

// El aviso de crédito de consumo puede indicar la cuota y la cartola decir
// solamente «Pago Préstamo». Si ambos la indican, los números deben coincidir.
const loanPayment =
  /^PAGO (?:PRESTAMO|(?:(?:DE )?CUOTA(?: (\d{1,3}))? DE )?CREDITO DE CONSUMO)$/

export function parseLoanPayment(description: string) {
  const match = bankText(description).match(loanPayment)
  if (!match) return null
  return { installmentNumber: match[1] ? Number(match[1]) : null }
}

export function equivalentBankText(a: string, b: string): boolean {
  const left = bankText(a)
  const right = bankText(b)
  if (!left || !right) return false
  if (left.replaceAll(" ", "") === right.replaceAll(" ", "")) return true
  const x = left.match(loanPayment)
  const y = right.match(loanPayment)
  return !!x && !!y && (!x[1] || !y[1] || x[1] === y[1])
}
