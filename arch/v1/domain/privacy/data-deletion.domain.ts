// Borrar la cuenta y todos sus datos, a pedido de la persona. Pide tiempo a propósito: hasta la fecha
// se puede cancelar. La Ley 21.719 (art. 11) da 30 días corridos para responder una supresión.
export const DELETION_GRACE_DAYS = 30

export type DataDeletionRequest = {
  id: string
  userId: string
  requestedAt: Date
  scheduledFor: Date
}

export function deletionDate(requestedAt: Date): Date {
  return new Date(requestedAt.getTime() + DELETION_GRACE_DAYS * 86_400_000)
}

export class DataDeletionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "DataDeletionError"
  }
}

// Sin administrador nadie podría manejar las integraciones; sin usuarios, /setup queda abierto.
export class LastAdminError extends DataDeletionError {
  constructor() {
    super("Eres la única persona que administra Luca Plan. Nombra a otra antes de borrar tus datos.")
    this.name = "LastAdminError"
  }
}

export interface DataDeletionRepository {
  findPending(userId: string): Promise<DataDeletionRequest | null>
  // Con una pendiente devuelve esa misma: pedirlo dos veces no corre la fecha.
  request(userId: string, requestedAt: Date, scheduledFor: Date): Promise<DataDeletionRequest>
  cancel(userId: string): Promise<DataDeletionRequest | null>
  listDue(now: Date): Promise<DataDeletionRequest[]>
  isLastAdmin(userId: string): Promise<boolean>
  // Borra todo lo de la persona y marca la solicitud, en una transacción. False = ya no estaba
  // pendiente (se canceló justo antes) y no se borró nada.
  erase(request: DataDeletionRequest, now: Date): Promise<boolean>
}

export interface DataDeletionMailer {
  requested(userId: string, scheduledFor: Date): Promise<void>
}
