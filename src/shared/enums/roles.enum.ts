export enum PlatformRole {
  SUPER_ADMIN = 'SUPER_ADMIN'
}

export enum TenantRole {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  RECEPTIONIST = 'RECEPTIONIST',
  TRAINER = 'TRAINER',
  ACCOUNTANT = 'ACCOUNTANT',
  CUSTOMER = 'CUSTOMER'
}

export type AnyRole = PlatformRole | TenantRole;

