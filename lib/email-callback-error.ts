// El parámetro reason vuelve en la URL. Solo se muestran mensajes conocidos.
export function emailCallbackError(reason: string | null | undefined): string {
  switch (reason) {
    case "denied":
      return "No se autorizó la lectura del correo. Puedes volver a intentarlo."
    case "session":
      return "Vuelve a iniciar sesión para conectar tu correo."
    case "state":
      return "La autorización venció. Vuelve a conectar tu correo."
    case "no_refresh_token":
      return "Vuelve a conectar tu correo y acepta el permiso de lectura."
    case "provider":
      return "Pide a quien administra Luca Plan que revise las claves del proveedor de correo."
    case "method":
      return "Este banco ya usa otro método de conexión."
    case "label":
      return "Agrega una etiqueta para distinguir las cuentas del mismo banco."
    case "duplicate":
      return "Este banco ya está conectado a ese correo."
    case "deletion":
      return "Pediste borrar tus datos. Cancela la solicitud en Perfil para conectar tu correo."
    default:
      return "No se pudo conectar el correo. Intenta de nuevo."
  }
}
