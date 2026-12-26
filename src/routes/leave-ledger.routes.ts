import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { createRequireAdminHook, getDepartmentScope } from '../security/http-auth.js';
import { isoDateSchema, parseOrThrow } from '../validators/common.js';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const cellBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  employeeId: z.string().trim().min(1).max(64),
  workDate: isoDateSchema,
  shiftCode: z.string().trim().max(40).default(''),
  cellNote: z.string().trim().max(255).nullish(),
});

const configBodySchema = z.object({
  year: z.coerce.number().int().min(2020).max(2040),
  contractDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  annualEntitlementDays: z.coerce.number().min(0).max(30).optional(),
  seniorityDaysOverride: z.coerce.number().min(0).max(20).nullable().optional(),
  carryOverDays: z.coerce.number().min(0).max(2).optional(),
  carryOverExpiryDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notes: z.string().trim().max(255).nullable().optional(),
});

export function registerLeaveLedgerRoutes(app: FastifyInstance, container: AppContainer): void {
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/leave-ledger', async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const deptScope = getDepartmentScope(request);
      const year = Number(q.year) || 2026;
      const month = Number(q.month) || 12;
      const status =
        q.status === 'INACTIVE' || q.status === 'ALL' ? q.status : 'ACTIVE';
      const data = await container.services.leaveLedger.getLedger({
        year,
        month,
        department: deptScope ?? (q.department || 'BD'),
        status,
        search: q.search || undefined,
      });
      return reply.code(200).send({ data });
    });

    scope.put('/api/leave-ledger/cell', async (request, reply) => {
      const body = parseOrThrow(cellBodySchema, request.body);
      const deptScope = getDepartmentScope(request);
      const res = await container.services.leaveLedger.setCell(
        {
          department: deptScope ?? body.department,
          employeeId: body.employeeId,
          workDate: body.workDate,
          shiftCode: body.shiftCode,
          cellNote: body.cellNote ?? null,
        },
        request.actor!,
      );
      return reply.code(200).send({ data: res });
    });

    scope.put('/api/leave-ledger/config/:employeeId', async (request, reply) => {
      const { employeeId } = request.params as { employeeId: string };
      const body = parseOrThrow(configBodySchema, request.body);
      const saved = await container.services.leaveLedger.updateConfig(
        employeeId,
        body,
        request.actor!,
      );
      return reply.code(200).send({ data: saved });
    });

    scope.get('/api/leave-ledger/export-excel', async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const deptScope = getDepartmentScope(request);
      const year = Number(q.year) || 2026;
      const month = Number(q.month) || 12;
      const file = await container.services.leaveLedger.exportExcel({
        year,
        month,
        department: deptScope ?? (q.department || 'BD'),
      });
      return reply
        .code(200)
        .header('Content-Type', XLSX_MIME_TYPE)
        .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
        .header('Content-Length', String(file.buffer.length))
        .send(file.buffer);
    });
  });
}
