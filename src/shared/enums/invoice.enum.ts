export enum InvoiceStatus {
  DRAFT = 'DRAFT',
  ISSUED = 'ISSUED',
  PARTIALLY_PAID = 'PARTIALLY_PAID',
  PAID = 'PAID',
  OVERDUE = 'OVERDUE',
  VOID = 'VOID'
}

export enum InvoiceLineItemType {
  PLAN = 'PLAN',
  CHARGE = 'CHARGE',
  CUSTOM_CHARGE = 'CUSTOM_CHARGE',
  DISCOUNT = 'DISCOUNT',
  TAX = 'TAX',
  CUSTOM = 'CUSTOM'
}
