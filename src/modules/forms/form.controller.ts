import { Request, Response, NextFunction } from 'express';
import { FormService } from './form.service';
import { ResponseUtil } from '../../shared/utils/response';
import { createFormSchema, updateFormSchema, publishFormSchema } from './form.validation';

export class FormController {
  public static async listForms(req: Request, res: Response, next: NextFunction) {
    try {
      const forms = await FormService.listForms(req.tenantId!);
      return ResponseUtil.success(res, forms, 'Registration forms retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getActiveForm(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await FormService.getActiveFormForTenant(req.tenantId!);
      return ResponseUtil.success(res, result, 'Active registration form retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getFormById(req: Request, res: Response, next: NextFunction) {
    try {
      const form = await FormService.getFormById(req.tenantId!, req.params.id as string);
      return ResponseUtil.success(res, form, 'Registration form retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async createForm(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createFormSchema.parse(req.body);
      const form = await FormService.createForm(
        req.tenantId!,
        req.user!._id,
        validated,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, form, 'Registration form created successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async updateForm(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updateFormSchema.parse(req.body);
      const form = await FormService.updateForm(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, form, 'Registration form updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async publishForm(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = publishFormSchema.parse(req.body || {});
      const result = await FormService.publishForm(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, result, 'Registration form version published successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async activateForm(req: Request, res: Response, next: NextFunction) {
    try {
      const form = await FormService.activateForm(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, form, 'Registration form activated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async deactivateForm(req: Request, res: Response, next: NextFunction) {
    try {
      const form = await FormService.deactivateForm(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, form, 'Registration form deactivated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async archiveForm(req: Request, res: Response, next: NextFunction) {
    try {
      const form = await FormService.archiveForm(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, form, 'Registration form archived successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getFormVersions(req: Request, res: Response, next: NextFunction) {
    try {
      const versions = await FormService.getFormVersions(req.tenantId!, req.params.id as string);
      return ResponseUtil.success(res, versions, 'Registration form versions retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getFormVersion(req: Request, res: Response, next: NextFunction) {
    try {
      const version = await FormService.getFormVersion(
        req.tenantId!,
        req.params.id as string,
        parseInt(req.params.version as string, 10)
      );
      return ResponseUtil.success(res, version, 'Registration form version retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }
}
