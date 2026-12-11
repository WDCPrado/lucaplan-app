"use client"

import { useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { Ellipsis, Pencil, Trash2 } from "lucide-react"
import { useTheme } from "next-themes"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu"
import { ResponsiveModal } from "@/components/ui/responsive-modal"
import { DatePicker, DateTimePicker } from "@/components/finance/date-picker"
import { Segmented } from "@/components/finance/segmented"
import { getGlass, setGlass, subscribeGlass } from "@/lib/glass-level"

export default function LiquidGlassPreview() {
  const { resolvedTheme, setTheme } = useTheme()
  const [notice, setNotice] = useState("Controles listos")
  const [modal, setModal] = useState(false)
  const [date, setDate] = useState("2026-12-10")
  const [snapshot, setSnapshot] = useState("2026-12-10T09:03")
  const [range, setRange] = useState([10000, 80000])
  const [category, setCategory] = useState("compras")
  const [period, setPeriod] = useState("mes")
  const level = useSyncExternalStore(subscribeGlass, getGlass, () => 2)
  const dateControl = (
    <DatePicker
      id="preview-date"
      value={date}
      onChange={setDate}
      fromDate="2026-11-22"
      toDate="2026-12-23"
    />
  )
  return (
    <main className="page-container min-h-dvh space-y-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-title font-semibold">Controles Liquid Glass</h1>
        <Button
          variant="secondary"
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
        >
          Cambiar tema
        </Button>
      </div>
      <p className="text-callout text-ink-2">
        Vista interactiva con datos ficticios y los mismos controles de la app.
      </p>
      <div className="grid gap-6 md:grid-cols-2">
        <section className="space-y-4 rounded-2xl bg-card p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-title font-semibold">Acciones</h2>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Más acciones">
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Cuenta demo</DropdownMenuLabel>
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault()
                    setNotice("Menú conservado abierto")
                  }}
                >
                  Mantener abierto
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setModal(true)}>
                  <Pencil />
                  Editar
                </DropdownMenuItem>
                <DropdownMenuItem disabled>
                  Acción no disponible
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setNotice("Acción de ejemplo seleccionada")}
                >
                  <Trash2 />
                  Eliminar ejemplo
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => setNotice("Cambios de ejemplo guardados")}>
              Guardar
            </Button>
            <Button variant="secondary" onClick={() => setModal(true)}>
              Abrir formulario
            </Button>
            <Button disabled>Guardando…</Button>
            <Button variant="outline" asChild>
              <Link href="/design">Volver a diseños</Link>
            </Button>
          </div>
          <p role="status" className="text-callout text-ink-2">
            {notice}
          </p>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger aria-label="Categoría">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="compras">Compras</SelectItem>
              <SelectItem value="cuentas">Cuentas</SelectItem>
              <SelectItem value="viajes">Viajes</SelectItem>
            </SelectContent>
          </Select>
          <Segmented
            value={period}
            onChange={setPeriod}
            label="Período"
            options={[
              { value: "mes", label: "Mes" },
              { value: "ciclo", label: "Ciclo" },
            ]}
          />
          <Tabs defaultValue="resumen">
            <TabsList>
              <TabsTrigger value="resumen">Resumen</TabsTrigger>
              <TabsTrigger value="detalle">Detalle</TabsTrigger>
            </TabsList>
            <TabsContent value="resumen">
              Disponible para gastar: $120.000
            </TabsContent>
            <TabsContent value="detalle">
              Gastado: $80.000 · Comprometido: $20.000
            </TabsContent>
          </Tabs>
        </section>
        <section className="space-y-4 rounded-2xl bg-card p-6">
          <h2 className="text-title font-semibold">Apariencia y filtros</h2>
          <label className="flex items-center justify-between gap-3">
            Modo oscuro
            <Switch
              checked={resolvedTheme === "dark"}
              onCheckedChange={(dark) => setTheme(dark ? "dark" : "light")}
            />
          </label>
          <p className="text-callout">Transparencia: {level} (4 = sólida)</p>
          <Slider
            aria-label="Transparencia"
            value={[level]}
            min={0}
            max={4}
            step={1}
            onValueChange={([next]) => setGlass(next)}
            onValueCommit={([next]) => setNotice(`Transparencia guardada: ${next}`)}
          />
          <p className="text-callout">
            Monto: ${range[0].toLocaleString("es-CL")} a $
            {range[1].toLocaleString("es-CL")}
          </p>
          <Slider
            aria-label="Rango de montos"
            min={0}
            max={100000}
            step={1000}
            value={range}
            onValueChange={setRange}
          />
          <label htmlFor="preview-date" className="block text-callout">
            Fecha dentro del ciclo
          </label>
          {dateControl}
          <DateTimePicker value={snapshot} onChange={setSnapshot} />
          <p className="text-callout text-ink-2">
            Fecha: {date} · Saldo: {snapshot}
          </p>
        </section>
      </div>
      <ResponsiveModal
        open={modal}
        onOpenChange={setModal}
        title="Editar ejemplo"
      >
        <div className="space-y-4">
          <p>
            Abre el selector para comprobar la hoja superpuesta y el regreso del
            foco.
          </p>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="secondary"
                aria-label="Más acciones del formulario"
              >
                Acciones del formulario
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem
                onSelect={() => setNotice("Acción del formulario completada")}
              >
                Acción de prueba
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DatePicker
            value={date}
            onChange={setDate}
            fromDate="2026-11-22"
            toDate="2026-12-23"
          />
        </div>
      </ResponsiveModal>
    </main>
  )
}
