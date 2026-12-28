export const pendingCategorizationFilter = (userId: string) =>
  ({
    userId,
    categoryId: null,
    status: "confirmed",
    isInternal: false,
    reviewed: false,
    recurringTemplateId: null,
    installmentItemId: null,
  }) as const
