import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { LEAVE_LEDGER_BUCKETS, SHIFT_CATEGORIES } from '../domain/shift-formula.js';
import { createRequireAdminHook, getDepartmentScope } from '../security/http-auth.js';
import { parseOrThrow } from '../validators/common.js';

const mealConfigBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  displayName: z.string().trim().min(1).max(150).optional(),
  extraLunchPerDay: z.coerce.number().int().min(0).max(500),
  extraDinnerPerDay: z.coerce.number().int().min(0).max(500),
});

const shiftRuleCreateSchema = z.object({
  department: z.string().trim().max(100).optional(),
  shiftCode: z.string().trim().min(1, 'Ký hiệu ca là bắt buộc.').max(40),
  category: z.enum(SHIFT_CATEGORIES),
  countsAsWork: z.boolean().default(true),
  workDaysWeight: z.coerce.number().min(0).max(3),
  countsAsLunch: z.boolean().default(false),
  countsAsDinner: z.boolean().default(false),
  timesheetSymbol: z.string().trim().max(20).nullish(),
  leaveLedgerBucket: z
    .union([z.enum(LEAVE_LEDGER_BUCKETS), z.literal(''), z.null()])
    .optional()
    .transform((v) => (v === '' ? null : v ?? null)),
  description: z.string().trim().max(200).nullish(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
});

const shiftRulePatchSchema = z
  .object({
    shiftCode: z.string().trim().min(1).max(40).optional(),
    category: z.enum(SHIFT_CATEGORIES).optional(),
    countsAsWork: z.boolean().optional(),
    workDaysWeight: z.coerce.number().min(0).max(3).optional(),
    countsAsLunch: z.boolean().optional(),
    countsAsDinner: z.boolean().optional(),
    timesheetSymbol: z.string().trim().max(20).nullable().optional(),
    leaveLedgerBucket: z
      .union([z.enum(LEAVE_LEDGER_BUCKETS), z.literal(''), z.null()])
      .optional(),
    description: z.string().trim().max(200).nullable().optional(),
    sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Cần ít nhất một trường để cập nhật.');

const simulateBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  shiftCode: z.string().trim().max(40),
  employeeId: z.string().trim().max(64).nullish(),
  otHours: z.coerce.number().min(0).max(24).optional(),
  manualMealOverride: z
    .object({ hasLunch: z.boolean(), hasDinner: z.boolean() })
    .nullish(),
});

export function registerShiftRuleRoutes(app: FastifyInstance, container: AppContainer): void {
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/shift-rules', async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const deptScope = getDepartmentScope(request);
      const data = await container.services.shiftRules.getBundle(deptScope ?? (q.department || 'BD'));
      return reply.code(200).send({ data });
    });

    scope.patch('/api/shift-rules/meal-config', async (request, reply) => {
      const body = parseOrThrow(mealConfigBodySchema, request.body);
      const deptScope = getDepartmentScope(request);
      const data = await container.services.shiftRules.updateMealConfig(
        {
          department: deptScope ?? body.department ?? 'BD',
          displayName: body.displayName,
          extraLunchPerDay: body.extraLunchPerDay,
          extraDinnerPerDay: body.extraDinnerPerDay,
        },
        request.actor!,
      );
      return reply.code(200).send({ data });
    });

    scope.post('/api/shift-rules', async (request, reply) => {
      const body = parseOrThrow(shiftRuleCreateSchema, request.body);
      const deptScope = getDepartmentScope(request);
      const data = await container.services.shiftRules.createRule(
        {
          ...body,
          department: deptScope ?? body.department ?? 'BD',
        },
        request.actor!,
      );
      return reply.code(201).send({ data });
    });

    scope.patch('/api/shift-rules/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parseOrThrow(shiftRulePatchSchema, request.body);
      const normalized = {
        ...body,
        leaveLedgerBucket:
          body.leaveLedgerBucket === '' ? null : body.leaveLedgerBucket,
      };
      const data = await container.services.shiftRules.updateRule(id, normalized, request.actor!);
      return reply.code(200).send({ data });
    });

    scope.delete('/api/shift-rules/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const data = await container.services.shiftRules.deleteRule(id, request.actor!);
      return reply.code(200).send({ data });
    });

    scope.post('/api/shift-rules/reset-defaults', async (request, reply) => {
      const body = (request.body ?? {}) as { department?: string };
      const deptScope = getDepartmentScope(request);
      const data = await container.services.shiftRules.resetDefaults(
        deptScope ?? body.department ?? 'BD',
        request.actor!,
      );
      return reply.code(200).send({ data });
    });

    scope.post('/api/shift-rules/simulate', async (request, reply) => {
      const body = parseOrThrow(simulateBodySchema, request.body);
      const deptScope = getDepartmentScope(request);
      const data = await container.services.shiftRules.simulate({
        department: deptScope ?? body.department ?? 'BD',
        shiftCode: body.shiftCode,
        employeeId: body.employeeId ?? null,
        otHours: body.otHours ?? 0,
        manualMealOverride: body.manualMealOverride ?? null,
      });
      return reply.code(200).send({ data });
    });
  });
}
