# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Hoy: Willy y un círculo cercano de dos o tres personas, en uso real y diario. El repo es público:
cualquiera puede levantar su propia instancia, y en cada una se puede autorizar una lista de correos con `WHITELIST_REGISTER` o abrir el registro con `SIGNUP_OPEN=true`.

El usuario que el producto persigue es una persona en Chile que administra sus finanzas
personales sobre todo desde el teléfono, recibe las notificaciones de compra de su banco por
correo y necesita entender saldos, cupos, movimientos y presupuestos sin hacer cálculos
manuales.

## Product Purpose

Luca Plan reúne cuentas, tarjetas y movimientos, los categoriza y los convierte en un plan
mensual confiable. El éxito es que el usuario pueda cuadrar su situación financiera real y
saber cuánto tiene disponible hoy.

## Positioning

Dos mecanismos que un producto vecino no podría copiar diciendo lo mismo:

- **Se conecta al correo, no al banco.** Los bancos ya avisan cada compra por email; Luca Plan
  filtra por remitente con permiso delegado de lectura del buzón (`Mail.Read`, revocable) y
  convierte cada aviso en un movimiento categorizado. Nunca conoce las claves bancarias y no
  puede mover dinero. No hay agregador bancario detrás.
- **Cada período tiene su plan.** El mes calendario y el ciclo de tarjeta comparten movimientos.
  Cada modo conserva sus propios topes y los hereda de un período al siguiente.

## Operating Context

- El uso principal es móvil, con la app añadida a la pantalla de inicio — condición de las
  notificaciones push en iOS 16.4+. El escritorio es el segundo lugar donde se consulta.
- Los datos entran solos desde las notificaciones de correo del banco (Banco de Chile, Banco
  BICE y MACHBANK —solo débito— vía Outlook o Gmail). Un mismo correo puede alimentar
  varios bancos.
- Lo que el correo no avisa (saldos, cupos y cargos que el banco no notificó) se corrige desde el
  plugin MCP (WDC-148).
- En cada período hay un límite global y topes por categoría. Lo que aún no se asignó queda
  «por presupuestar».
- Dos monedas conviven en el mismo instrumento: cupo nacional en CLP y cupo internacional en
  USD. La conversión USD→CLP es referencial, con el dólar observado de findic.cl o, si no responde, de mindicador.cl.
- La revisión usa datos ficticios en local y en el entorno de PR de Railway. Cada feature
  aporta sus casos a [la misma cuenta demo](development.md#sembrar-los-datos-de-la-feature).

## Capabilities and Constraints

Reglas de dominio — no son detalles de UI; romper una rompe los números:

- Los saldos y cupos CLP y USD permanecen separados: nunca se mezclan. Los gastos en USD
  entran al plan convertidos a CLP con el dólar observado de su fecha (referencial); sin dólar
  observado quedan fuera de los totales con aviso, nunca con una tasa inventada.
  Los abonos de ingreso en USD se mantienen separados del ingreso en CLP.
- Cada ingreso programado aporta el mayor entre lo esperado y lo abonado mientras el período
  sigue abierto. Al cierre solo cuentan los abonos reales. Los abonos sueltos cuentan una vez.
- El gasto del plan incluye todo gasto confirmado, con o sin categoría o tope. Un
  [reembolso](reimbursement-budgets.md) reduce el gasto de la compra y la parte del abono
  que cuenta como ingreso, incluso si pertenecen a períodos o monedas distintos.
- En el período abierto, el disponible para gastar es el menor entre el margen (ingresos menos gastos y compromisos)
  y lo que queda de los topes de categoría tras descontar todos los gastos y compromisos,
  incluso sin categoría. Sin topes manda el margen. El disponible puede ser negativo.
- La curva de ritmo global considera los gastos de categorías con ritmo activo y excluye los
  pagos de recurrentes y cuotas.
- En Recurrentes, los totales usan el mismo [período en curso](../arch/v1/application/finance-use-cases/plan-period-use-case.ts)
  que la cabecera y `planificar_periodo`. Una cuota pertenece al período de su vencimiento (en
  tarjeta, su cierre) y, ya pagada, cuenta por lo pagado. Lo proyectado se identifica y no es deuda.
- Cada recurrente muestra el estado de sus cobros en ese mismo período: cobrado, pendiente o sin cobro.
  Un cobro del ciclo anterior no cuenta para este, aunque sea del mismo mes calendario.
- Una cuota de tarjeta que pasó su cierre sin conciliar está facturada, no atrasada: la app no
  conoce el vencimiento ni el pago de la factura. Un préstamo sí se atrasa al pasar su vencimiento.
  Lo pendiente de períodos anteriores se muestra aparte y no suma al período en curso.
- Sobregiro y cupos de crédito son deuda, no caja disponible.
- Los movimientos internos no consumen presupuesto.
- La plata de terceros se [reserva aparte](third-party-funds.md): no es ingreso ni gasto y se descuenta de la caja propia,
  que puede quedar negativa sin que la línea esté en uso.
- Al calcular cuánto repartir se descuenta solo el [déficit del período anterior](../arch/v1/domain/finance/budget-period.domain.ts),
  es decir, el gasto realizado que los ingresos no cubrieron. Superar un tope o tener pagos
  pendientes no basta para generar déficit. El [tope que sigue al ingreso](../arch/v1/application/finance-use-cases/follow-income.ts)
  se actualiza cuando el total para repartir es positivo. Un tope manual se conserva.

Constraints del sistema:

- En una cuenta conectada los cargos manuales se rechazan: se contarían dos veces cuando llegue
  el correo.
- La persona confirma los saldos y cupos leídos de una imagen antes de guardarlos. La
  categorización automática de movimientos se puede corregir.
- Los cuerpos de correo se procesan en memoria y nunca se persisten. De cada aviso se conserva
  el movimiento y su referencia para evitar duplicados. El refresh token se guarda cifrado (AES-256-GCM).
- Sin `OPENAI_API_KEY` se pueden ingresar los saldos a mano, vincular movimientos y
  asignarles una categoría manualmente.
- Push es Web Push estándar (VAPID), sin tienda ni SDK de terceros: Android, Windows e iOS 16.4+
  instalada.
- Cada cuenta bancaria conectada y sus tarjetas reciben avisos de un único buzón de Gmail u Outlook. Se puede cambiar sin borrar el historial. Si el aviso aparece en otro buzón conectado, se propone el cambio y se espera confirmación.

Terminología del producto: *cupo nacional* / *cupo internacional*, *por presupuestar*,
*movimiento*.

Sin decidir, y que no debe darse por resuelto: si el producto se abre a un público real y con
qué modelo (hoy no hay ninguno).

## Brand Commitments

- Nombre **Luca Plan**; lema "Este mes sí tiene un plan." Hecho en Chile, español de Chile.
- Voz clara, serena y confiable: habla directo y muestra los datos financieros con precisión,
  sin dramatizar ni decorar información sensible.
- Open source con licencia MIT, repo público.
- Promesa que no se puede romper ni matizar: nunca conoce las claves bancarias, el permiso es de
  solo lectura y revocable, y la app no puede mover dinero.
- Privacidad conforme a la Ley 19.628 y preparada para la Ley 21.719 (Chile).

## Evidence on Hand

- Capturas históricas de la app anteriores al rediseño en `docs/images/`: `landing-hero.png`, `app-components.png`,
  `ai-categorization.png`, `email-connection.png`. Se pueden tomar más de la app corriendo.
- Repo público con licencia MIT: <https://github.com/WDCPrado/lucaplan-app>. El código abierto
  es evidencia verificable de las promesas de privacidad y de permiso mínimo.
- Existen métricas de uso reales, pero son de uso propio y del círculo cercano: cualquier cifra
  que se muestre debe declarar esa escala en vez de sugerir adopción masiva.
- **No hay** testimonios de terceros, casos de estudio, prensa ni clientes. No se inventan.

## Product Principles

1. **Un número inventado es peor que un número ausente.** Cuando no alcanza para calcular, se
   deja el dato intacto y se dice qué falta.
2. **Confirmar los importes leídos de imágenes** antes de guardarlos y permitir corregirlos
   donde después se consultan.
3. **El acceso es el mínimo y es revocable.** Leer correo, nunca mover dinero; y lo que no es el
   movimiento en sí no se guarda.
4. **Cada período tiene su plan.** Los topes se heredan dentro de cada modo.
5. **La IA es una comodidad, no un requisito.** Si falta o falla, la app sigue sirviendo.

## Accessibility & Inclusion

Mantener contraste WCAG AA, foco visible, navegación por teclado, objetivos táctiles cómodos y
soporte para movimiento o transparencia reducidos. Los montos no deben depender solo del color
para comunicar su significado.

La dirección visual se documenta en [Diseño de Luca Plan](../DESIGN.md).

## Anti-references

- Formularios bancarios genéricos separados de la representación real de la cuenta o tarjeta.
- Interfaces fintech recargadas, con brillo, color o movimiento decorativo.
- Campos monetarios sin formato local o que obligan al usuario a calcular deuda y disponibilidad.
- Etiquetas técnicas usadas como contenido principal, por ejemplo mostrar el tipo de
  notificación en vez del comercio.

## Design Principles

- Mostrar disponibilidad como dato principal y derivar la deuda cuando sea posible.
- Editar los datos en el mismo contexto visual donde después se consultan.
- Usar una sola fuente de formato monetario para cada moneda.
- Mantener separadas las monedas y explicar cualquier estimación.
- Priorizar el flujo móvil, con controles familiares y acciones inequívocas.
