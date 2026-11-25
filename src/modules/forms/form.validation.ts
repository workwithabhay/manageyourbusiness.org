import { z } from 'zod';
import { FormFieldType, FormTemplateType } from '../../shared/enums/form.enum';

export const formFieldValidationSchema = z.object({
  min: z.number().optional(),
  max: z.number().optional(),
  pattern: z.string().optional(),
  minDate: z.string().optional(),
  maxDate: z.string().optional()
});

export const formFieldDefinitionSchema = z
  .object({
    key: z
      .string()
      .min(2, 'Field key must be at least 2 characters')
      .max(40, 'Field key must not exceed 40 characters')
      .regex(
        /^[a-zA-Z0-9_]+$/,
        'Field key must contain only letters, numbers, and underscores'
      ),
    label: z.string().min(1, 'Label is required').max(100, 'Label is too long'),
    type: z.nativeEnum(FormFieldType),
    required: z.boolean().default(false),
    placeholder: z.string().max(100).optional(),
    helpText: z.string().max(200).optional(),
    options: z.array(z.string().min(1)).optional(),
    validation: formFieldValidationSchema.optional(),
    order: z.number().int().default(0),
    isSystemField: z.boolean().default(false)
  })
  .superRefine((data, ctx) => {
    // If SELECT, MULTI_SELECT, or RADIO, options must be non-empty
    if (
      [FormFieldType.SELECT, FormFieldType.MULTI_SELECT, FormFieldType.RADIO].includes(
        data.type
      )
    ) {
      if (!data.options || data.options.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Options array cannot be empty for field type ${data.type}`,
          path: ['options']
        });
      }
    }
  });

export const createFormSchema = z.object({
  name: z.string().min(2, 'Form name must be at least 2 characters').max(100),
  templateType: z.nativeEnum(FormTemplateType),
  description: z.string().max(500).optional(),
  fields: z.array(formFieldDefinitionSchema).optional(),
  submitMessage: z.string().max(500).optional()
});

export const updateFormSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  description: z.string().max(500).optional(),
  fields: z.array(formFieldDefinitionSchema).optional(),
  submitMessage: z.string().max(500).optional()
});

export const publishFormSchema = z.object({
  title: z.string().min(2).max(100).optional(),
  description: z.string().max(500).optional(),
  submitMessage: z.string().max(500).optional()
});

export type CreateFormInput = z.infer<typeof createFormSchema>;
export type UpdateFormInput = z.infer<typeof updateFormSchema>;
export type PublishFormInput = z.infer<typeof publishFormSchema>;

