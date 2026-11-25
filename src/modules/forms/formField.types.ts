import { FormFieldType } from '../../shared/enums/form.enum';

export interface IFormFieldValidation {
  min?: number;
  max?: number;
  pattern?: string;
  minDate?: string;
  maxDate?: string;
}

export interface IFormFieldDefinition {
  key: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  placeholder?: string;
  helpText?: string;
  options?: string[];
  validation?: IFormFieldValidation;
  order: number;
  isSystemField: boolean;
}

export const PROTECTED_SYSTEM_FIELD_KEYS = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'gender',
  'dateOfBirth',
  'address',
  'emergencyContact'
] as const;

