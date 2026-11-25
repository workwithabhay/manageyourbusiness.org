export enum InvoiceStatus {
  DRAFT = 'DRAFT',
  ISSUED = 'ISSUED',
  VOID = 'VOID',
  OVERDUE = 'OVERDUE'
}

export enum InvoiceLineItemType {
  PLAN = 'PLAN',
  CHARGE = 'CHARGE',
  CUSTOM_CHARGE = 'CUSTOM_CHARGE',
  DISCOUNT = 'DISCOUNT',
  TAX = 'TAX',
  CUSTOM = 'CUSTOM'
}
