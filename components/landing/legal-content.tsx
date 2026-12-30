import type { ReactNode } from "react"


function H(props: { children: ReactNode }) {
  return (
    <h2 className="pt-2 text-body font-semibold text-foreground">{props.children}</h2>
  )
}

const UPDATED = "Última actualización: diciembre de 2026"

export const LEGAL = {
  terminos: {
    title: "Términos y Condiciones",
    body: (
      <div className="space-y-4 text-callout text-ink-2">
        <p className="text-caption text-ink-3">{UPDATED}</p>
        <p>
          Estos Términos y Condiciones regulan el uso de Luca Plan, una
          aplicación web de planificación de finanzas personales, en su servicio
          hospedado en lucaplan.cl. Al crear una cuenta o usar el servicio,
          aceptas estos términos. El código fuente de Luca Plan es open source
          bajo licencia MIT: si instalas y ejecutas tu propia instancia, esa
          licencia — y no estos términos — rige ese uso.
        </p>
        <H>1. El servicio</H>
        <p>
          Luca Plan te permite organizar presupuestos mensuales, registrar
          movimientos y conectar cuentas bancarias en modalidad de solo lectura.
          Luca Plan es una herramienta informativa: no mueve dinero, no ejecuta
          pagos ni transferencias, y no constituye asesoría financiera,
          tributaria ni de inversión.
        </p>
        <H>2. Tu cuenta</H>
        <p>
          Eres responsable de mantener la confidencialidad de tus credenciales y
          de la actividad que ocurra en tu cuenta. Debes entregar información
          veraz y mantenerla actualizada.
        </p>
        <H>3. Conexión por correo</H>
        <p>
          La información bancaria se obtiene desde las notificaciones que tu
          banco envía a tu correo electrónico. Al conectar tu cuenta de correo
          (por ejemplo, Outlook o Gmail, según los proveedores disponibles en la
          aplicación) autorizas a Luca Plan un permiso delegado de solo lectura,
          que puedes revocar en cualquier momento desde la cuenta de tu
          proveedor de correo. Luca Plan filtra los avisos de tus bancos
          conectados. En Gmail incluye los archivados. Si solicitas recuperar
          avisos anteriores, también busca en las carpetas de Outlook. Puedes
          autorizar por separado los comprobantes de transferencias que otros
          bancos envían a tus cuentas. El listado de emisores está en Lectura
          de avisos. Puedes retirar esta autorización en esa misma pantalla.
          Luca Plan nunca recibe tus claves bancarias ni puede enviar, mover o
          eliminar correos ni operar sobre tus cuentas.
        </p>
        <H>4. Lectura y categorización con IA</H>
        <p>
          Por defecto, Luca Plan usa reglas para leer los avisos. Puedes
          activar el lector de OpenAI por correo, junto con las reglas o por
          separado. El cambio se aplica a los nuevos avisos. Solo se analizan
          avisos anteriores con ese lector cuando lo solicitas expresamente.
          Puedes autorizar además que Luna interprete la frase de la
          operación con los datos personales ocultos.
        </p>
        <p>
          Luca Plan puede clasificar automáticamente tus movimientos usando
          inteligencia artificial. Esta clasificación es una sugerencia y puede
          contener errores; siempre puedes corregirla. Las decisiones
          financieras que tomes a partir de la información mostrada son de tu
          exclusiva responsabilidad.
        </p>
        <H>5. Propiedad intelectual</H>
        <p>
          El código fuente de Luca Plan es open source y se distribuye bajo la
          licencia MIT. El nombre, la marca, el diseño y los contenidos del
          servicio hospedado en lucaplan.cl son de propiedad de sus titulares;
          el uso del servicio no te otorga derechos sobre ellos más allá del
          derecho de uso personal de la aplicación.
        </p>
        <H>6. Disponibilidad y cambios</H>
        <p>
          El servicio se presta &quot;tal cual&quot; y puede experimentar
          interrupciones, mantenciones o cambios de funcionalidades. Podemos
          actualizar estos términos; los cambios relevantes se informarán dentro
          de la aplicación.
        </p>
        <H>7. Limitación de responsabilidad</H>
        <p>
          En la medida permitida por la ley chilena, Luca Plan no responde por
          perjuicios derivados de decisiones tomadas con base en la información
          mostrada, errores de categorización, ni por indisponibilidad del
          servicio o retrasos en la recepción de las notificaciones bancarias de
          tu correo.
        </p>
        <H>8. Término</H>
        <p>
          Puedes pedir el borrado de tu cuenta en cualquier momento desde Perfil;
          tus datos se eliminarán conforme a la Política de Privacidad. Podremos suspender
          cuentas que infrinjan estos términos o la ley.
        </p>
        <H>9. Ley aplicable</H>
        <p>
          Estos términos se rigen por las leyes de la República de Chile.
          Cualquier controversia será conocida por los tribunales ordinarios de
          justicia chilenos.
        </p>
      </div>
    ),
  },
  privacidad: {
    title: "Política de Privacidad",
    body: (
      <div className="space-y-4 text-callout text-ink-2">
        <p className="text-caption text-ink-3">Última actualización: diciembre de 2026</p>
        <p>
          Esta política describe cómo Luca Plan trata tus datos personales,
          conforme a la Ley N.º 19.628 sobre Protección de la Vida Privada y a
          la Ley N.º 21.719 de Protección de Datos Personales de Chile (en
          vigencia desde el 15 de octubre de 2027), a cuyo estándar esta política ya se
          anticipa.
        </p>
        <H>1. Responsable del tratamiento</H>
        <p>
          Luca Plan actúa como responsable del tratamiento de los datos
          personales que entregas al usar la aplicación. Puedes contactarnos
          para cualquier asunto de privacidad en{" "}
          <a
            href="mailto:wellitondacostaprado@gmail.com"
            className="font-semibold text-primary underline underline-offset-2"
          >
            wellitondacostaprado@gmail.com
          </a>
          .
        </p>
        <H>2. Qué datos tratamos</H>
        <p>
          (a) Datos de cuenta: nombre y correo electrónico. (b) Datos
          financieros: los movimientos y saldos que se extraen de las
          notificaciones bancarias de tu correo que autorizas a leer, y los
          movimientos, categorías y presupuestos que registras manualmente. El
          contenido de los correos se procesa en memoria. Guardamos los datos
          del movimiento y una referencia para evitar duplicados. Los avisos
          por revisar conservan el motivo, el emisor y la fecha. Cuando se
          identifica la cuenta de destino también se guardan el banco,
          los últimos cuatro dígitos, el monto y la moneda. Si corriges un
          aviso, guardamos la referencia a la cuenta que elegiste, el monto,
          la moneda y la fecha corregidos. (c) Datos de uso: preferencias y correcciones de
          categorización, que se usan para mejorar la clasificación de tus
          propios movimientos.
        </p>
        <H>3. Finalidad y base de licitud</H>
        <p>
          Tratamos tus datos exclusivamente para prestarte el servicio: mostrar
          tus finanzas, calcular presupuestos y categorizar movimientos. La base
          de licitud es la ejecución del contrato (estos términos) y tu
          consentimiento, que otorgas al conectar cada banco y que puedes
          revocar desconectándolo en cualquier momento.
        </p>
        <H>4. Encargados y terceros</H>
        <p>
          (a) Conexión por correo: interviene el proveedor de tu buzón —
          Microsoft (Microsoft Graph) para cuentas Outlook y
          Google (Gmail API) para cuentas Gmail —. Luca Plan accede con un
          permiso delegado de solo lectura y guarda el token de renovación cifrado
          en el servidor. Tus claves bancarias nunca se solicitan ni se
          transmiten. (b) Proveedor de IA: para categorizar, se envían
          descripciones y montos de movimientos, junto a los nombres y
          descripciones de tus categorías; no se envían tus credenciales ni
          identificadores bancarios. Si activas el lector Luna, enviamos
          a OpenAI el nombre del banco, palabras seleccionadas de un
          vocabulario financiero y etiquetas que representan datos del aviso.
          Las etiquetas se resuelven en Luca Plan. Si lo autorizas aparte,
          enviamos también una frase de la operación con los datos ocultos.
          El lector no recibe el correo completo, nombres de personas, montos,
          números de cuenta ni claves. Puedes apagarlo en Lectura de avisos.
        </p>
        <p>
          (c) Asistentes que conectas. Puedes conceder tres permisos
          opcionales por separado. Consultar avisos permite ver la fecha, el
          monto, el comercio o contraparte y la cuenta enmascarada. Interpretar
          avisos permite recibir las etiquetas y frases protegidas del último
          año, incluso si Luna está apagada o no se reconoció el aviso.
          Gestionar pendientes permite ver y corregir sus datos, marcarlos
          revisados y solicitar reintentos con Luna que usan créditos.
          Se incluyen otros emisores solo si habilitaste sus transferencias en
          ese buzón. El asistente no recibe el correo completo. Puedes revocar
          la conexión en cualquier momento. No vendemos tus datos ni los
          usamos para publicidad.
        </p>
        <H>5. Conservación y supresión</H>
        <p>
          Conservamos tus datos mientras mantengas tu cuenta. Al desconectar un
          banco dejamos de leer sus avisos y ocultamos sus cuentas, pero
          conservamos los movimientos ya registrados. Puedes pedir el borrado de
          tu cuenta y de todos tus datos en Perfil, sin costo: se ejecuta 30 días
          corridos después de la solicitud y hasta entonces puedes cancelarla.
          Durante ese plazo no leemos tu correo. Tras el borrado solo guardamos
          la constancia de la solicitud y sus fechas, sin tu nombre ni tu correo.
        </p>
        <H>6. Tus derechos</H>
        <p>
          Puedes ejercer los derechos de acceso, rectificación, supresión y
          oposición que reconoce la Ley 19.628 y, desde la entrada en vigencia
          de la Ley 21.719, también la portabilidad de tus datos; asimismo
          puedes revocar tu consentimiento sin efecto retroactivo. Podrás además
          reclamar ante la Agencia de Protección de Datos Personales una vez que
          entre en funciones.
        </p>
        <H>7. Seguridad</H>
        <p>
          Aplicamos medidas técnicas y organizativas razonables: cifrado en
          tránsito, token de acceso al correo cifrado en reposo (AES-256-GCM) y
          eliminado al desconectar el buzón o su último banco, cuerpos de correo no persistidos, y
          sesiones protegidas. Ningún sistema es infalible; te notificaremos las
          brechas de seguridad que la ley exija informar.
        </p>
        <H>8. Cambios</H>
        <p>
          Si modificamos esta política de forma relevante, te lo informaremos
          dentro de la aplicación antes de que los cambios entren en vigencia.
        </p>
      </div>
    ),
  },
} as const

export type LegalKey = keyof typeof LEGAL
