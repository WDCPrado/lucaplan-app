// Arte de tarjeta: NO usamos logos de terceros (son marca registrada). Estilo propio:
// el color de la tarjeta real de cada banco + el monograma del banco como marca de agua de
// fondo. Mismo criterio que la landing (monogramas, no logos).

export type CardVariant = "debito" | "credito"

type CardColors = Record<CardVariant, [from: string, middle: string, to: string]>

// Bancos sin color propio: azul (débito) / azul noche (crédito).
const DEFAULT_COLORS: CardColors = {
  debito: ["#112c99", "#214cdf", "#1031a7"],
  credito: ["#10192d", "#223358", "#182547"],
}

// Tonos tomados de las tarjetas que publica cada banco (dic 2026), oscurecidos donde el texto
// blanco no se leería. Si un banco emite varias, va una sola: las cuentas del mismo banco se
// distinguen por el número.
const BANK_COLORS: Record<string, CardColors> = {
  bice: {
    debito: ["#243d78", "#40579b", "#27417c"],
    credito: ["#0b050e", "#4b0760", "#1a0622"],
  },
  // MACH emite un solo diseño, morado.
  mach: {
    debito: ["#3b1a8f", "#6a2bc4", "#4a1fa3"],
    credito: ["#3b1a8f", "#6a2bc4", "#4a1fa3"],
  },
  santander: {
    debito: ["#a30d12", "#c4161c", "#9a0c11"],
    credito: ["#16181b", "#3b3f45", "#1f2226"],
  },
  bci: {
    debito: ["#015a85", "#01699a", "#01618f"],
    credito: ["#0e1615", "#2c3836", "#141c1b"],
  },
  estado: {
    debito: ["#173f70", "#23559b", "#1a467f"], // CuentaRUT azul
    credito: ["#9c3702", "#b04103", "#953402"],
  },
  itau: {
    debito: ["#9c3702", "#b04103", "#953402"],
    credito: ["#1f1d55", "#38348c", "#262364"],
  },
  falabella: {
    debito: ["#4b4d4c", "#626463", "#525453"],
    credito: ["#1c5f12", "#256e19", "#206615"], // CMR
  },
  scotiabank: {
    debito: ["#8f0d07", "#ae1a12", "#980e08"],
    credito: ["#0c1014", "#2d2d2c", "#1b1f23"],
  },
  // Al final: «Banco Santander Chile» también contiene «chile».
  chile: {
    debito: ["#052664", "#134e92", "#0b3478"],
    credito: ["#111112", "#2f2f32", "#19191b"], // Visa Signature e Infinite
  },
}

// El nombre de una cuenta manual es texto libre: «Banco Estado», «BancoEstado» y «Banco del
// Estado» son el mismo banco.
function bankKey(bankName: string): string | undefined {
  const name = bankName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
  return Object.keys(BANK_COLORS).find((key) => name.includes(key))
}

// Fondo de la tarjeta de una cuenta. Los tipos sin tarjeta usan el color de débito de su banco.
export function cardBackground(bankName: string, accountType: string): string {
  const colors = BANK_COLORS[bankKey(bankName) ?? ""] ?? DEFAULT_COLORS
  const [from, middle, to] = colors[variantForType(accountType) ?? "debito"]
  return `linear-gradient(135deg, ${from} 0%, ${middle} 55%, ${to} 100%)`
}

// Monograma propio por banco (sin logos de terceros). Fallback: iniciales del nombre.
const BANK_MONOGRAMS: Record<string, string> = {
  chile: "Ch",
  bice: "Bi",
  mach: "Mh",
  estado: "BE",
  santander: "S",
  bci: "Bci",
  scotiabank: "Sc",
  itau: "It",
  falabella: "Fa",
}

// Variante de tarjeta según el tipo de cuenta: checking = débito, credit_card = crédito.
// Los demás tipos (ahorro, billetera, …) no tienen tarjeta → null.
export function variantForType(accountType: string): CardVariant | null {
  if (accountType === "checking") return "debito"
  if (accountType === "credit_card") return "credito"
  return null
}

function monogramFor(bankName: string): string {
  return BANK_MONOGRAMS[bankKey(bankName) ?? ""] ?? bankName.slice(0, 2)
}

// Arte de la tarjeta: variante + monograma del banco (marca de fondo).
// null si el tipo no tiene tarjeta → la tarjeta cae a color plano.
export function resolveCardArt(
  bankName: string,
  accountType: string
): { variant: CardVariant; monogram: string } | null {
  const variant = variantForType(accountType)
  if (!variant) return null
  return { variant, monogram: monogramFor(bankName) }
}
