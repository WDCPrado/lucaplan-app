
export type CardVariant = "debito" | "credito"

type CardColors = Record<CardVariant, [from: string, middle: string, to: string]>

const DEFAULT_COLORS: CardColors = {
  debito: ["#112c99", "#214cdf", "#1031a7"],
  credito: ["#10192d", "#223358", "#182547"],
}

const BANK_COLORS: Record<string, CardColors> = {
  bice: {
    debito: ["#243d78", "#40579b", "#27417c"],
    credito: ["#0b050e", "#4b0760", "#1a0622"],
  },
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
    debito: ["#173f70", "#23559b", "#1a467f"],
    credito: ["#9c3702", "#b04103", "#953402"],
  },
  itau: {
    debito: ["#9c3702", "#b04103", "#953402"],
    credito: ["#1f1d55", "#38348c", "#262364"],
  },
  falabella: {
    debito: ["#4b4d4c", "#626463", "#525453"],
    credito: ["#1c5f12", "#256e19", "#206615"],
  },
  scotiabank: {
    debito: ["#8f0d07", "#ae1a12", "#980e08"],
    credito: ["#0c1014", "#2d2d2c", "#1b1f23"],
  },
  chile: {
    debito: ["#052664", "#134e92", "#0b3478"],
    credito: ["#111112", "#2f2f32", "#19191b"],
  },
}

function bankKey(bankName: string): string | undefined {
  const name = bankName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
  return Object.keys(BANK_COLORS).find((key) => name.includes(key))
}

export function cardBackground(bankName: string, accountType: string): string {
  const colors = BANK_COLORS[bankKey(bankName) ?? ""] ?? DEFAULT_COLORS
  const [from, middle, to] = colors[variantForType(accountType) ?? "debito"]
  return `linear-gradient(135deg, ${from} 0%, ${middle} 55%, ${to} 100%)`
}

export function variantForType(accountType: string): CardVariant | null {
  if (accountType === "checking") return "debito"
  if (accountType === "credit_card") return "credito"
  return null
}
