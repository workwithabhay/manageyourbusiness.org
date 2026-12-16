import { Request, Response, NextFunction } from 'express';
import { InvoiceService } from './invoice.service';
import { ResponseUtil } from '../../shared/utils/response';
import { listInvoicesQuerySchema, voidInvoiceSchema } from './invoice.validation';

export class InvoiceController {
  public static async listInvoices(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listInvoicesQuerySchema.parse(req.query);
      const result = await InvoiceService.listInvoices(req.tenantId!, query);
      return ResponseUtil.success(res, result.invoices, 'Invoices retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  public static async getCustomerBillingSummary(req: Request, res: Response, next: NextFunction) {
    try {
      const summary = await InvoiceService.getCustomerBillingSummary(
        req.tenantId!,
        req.params.customerId as string
      );
      return ResponseUtil.success(res, summary, 'Customer billing summary retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getInvoiceById(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await InvoiceService.getInvoiceById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, invoice, 'Invoice retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async voidInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = voidInvoiceSchema.parse(req.body);
      const invoice = await InvoiceService.voidInvoice(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, invoice, 'Invoice voided successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async renderInvoiceHtml(req: Request, res: Response, next: NextFunction) {
    try {
      const html = await InvoiceService.renderInvoiceHtml(
        req.tenantId!,
        req.params.id as string
      );
      res.setHeader('Content-Type', 'text/html');
      return res.status(200).send(html);
    } catch (err) {
      return next(err);
    }
  }
}
