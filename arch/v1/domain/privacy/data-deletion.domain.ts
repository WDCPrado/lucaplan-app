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

export class LastAdminError extends DataDeletionError {
  constructor() {
    super("Eres la única persona que administra Luca Plan. Nombra a otra antes de borrar tus datos.")
    this.name = "LastAdminError"
  }
}

export interface DataDeletionRepository {
  findPending(userId: string): Promise<DataDeletionRequest | null>
  request(userId: string, requestedAt: Date, scheduledFor: Date): Promise<DataDeletionRequest>
  cancel(userId: string): Promise<DataDeletionRequest | null>
  listDue(now: Date): Promise<DataDeletionRequest[]>
  isLastAdmin(userId: string): Promise<boolean>
  erase(request: DataDeletionRequest, now: Date): Promise<boolean>
}

export interface DataDeletionMailer {
  requested(userId: string, scheduledFor: Date): Promise<void>
}
