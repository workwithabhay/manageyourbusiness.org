import { describe, it, expect } from 'vitest';
import { PREDEFINED_TEMPLATES } from '../../src/modules/forms/templates/predefinedTemplates';
import { FormTemplateType, FormFieldType } from '../../src/shared/enums/form.enum';
import { formFieldDefinitionSchema, createFormSchema } from '../../src/modules/forms/form.validation';
import { CryptoUtil } from '../../src/shared/utils/crypto';

describe('Unit Tests: Form Builder, Predefined Templates & Field Validation', () => {
  it('TEMPLATE: Provides all 5 core industry templates with required customer fields', () => {
    const templates = [
      FormTemplateType.GYM,
      FormTemplateType.PG_HOSTEL,
      FormTemplateType.LIBRARY,
      FormTemplateType.YOGA,
      FormTemplateType.GENERAL
    ];

    for (const type of templates) {
      const template = PREDEFINED_TEMPLATES[type];
      expect(template).toBeDefined();
      expect(template.fields.length).toBeGreaterThanOrEqual(4);

      // Verify essential customer identity fields are present
      const firstNameField = template.fields.find((f) => f.key === 'firstName');
      const phoneField = template.fields.find((f) => f.key === 'phone');

      expect(firstNameField).toBeDefined();
      expect(firstNameField?.required).toBe(true);

      expect(phoneField).toBeDefined();
      expect(phoneField?.required).toBe(true);
    }
  });

  it('FIELD VALIDATION: Rejects select and radio fields if options array is empty', () => {
    const invalidSelectField = {
      key: 'preferredShift',
      label: 'Shift',
      type: FormFieldType.SELECT,
      required: true,
      options: [] // empty
    };

    const result = formFieldDefinitionSchema.safeParse(invalidSelectField);
    expect(result.success).toBe(false);
  });

  it('FIELD VALIDATION: Validates field key format (alphanumeric and underscore)', () => {
    const validField = {
      key: 'blood_group_1',
      label: 'Blood Group',
      type: FormFieldType.TEXT,
      required: false
    };
    expect(formFieldDefinitionSchema.safeParse(validField).success).toBe(true);

    const invalidField = {
      key: 'blood-group!invalid',
      label: 'Blood Group',
      type: FormFieldType.TEXT,
      required: false
    };
    expect(formFieldDefinitionSchema.safeParse(invalidField).success).toBe(false);
  });

  it('PHONE NORMALIZATION: Normalizes various Indian phone formats to standard 10-digit number', () => {
    expect(CryptoUtil.normalizePhone('9876543210')).toBe('9876543210');
    expect(CryptoUtil.normalizePhone('+91 98765 43210')).toBe('9876543210');
    expect(CryptoUtil.normalizePhone('91-98765-43210')).toBe('9876543210');
    expect(CryptoUtil.normalizePhone('09876543210')).toBe('9876543210');
    expect(CryptoUtil.normalizePhone('(98765) 43210')).toBe('9876543210');
  });

  it('PUBLIC TOKEN: Generates 64-character hex cryptographically secure unpredictable token', () => {
    const token1 = CryptoUtil.generatePublicToken();
    const token2 = CryptoUtil.generatePublicToken();

    expect(token1).toHaveLength(64);
    expect(token2).toHaveLength(64);
    expect(token1).not.toBe(token2);
  });
});

