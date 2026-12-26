import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { sameDepartment } from '../domain/department.js';
import {
  sortEmployeesByTemplateOrder,
  type ParsedWorkScheduleTemplate,
} from '../integrations/work-schedules/work-schedule.excel.js';
import { assertDepartmentAccess, getDepartmentScope } from '../security/http-auth.js';
import { ForbiddenError } from '../shared/errors.js';
import { idParamSchema, parseOrThrow, yearSchema } from '../validators/common.js';
import {
  presentBalanceSummary,
  presentEmployee,
  presentTransaction,
} from './presenters.js';

const empYearParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
  year: yearSchema,
});

export class EmployeeController {
  constructor(private readonly container: AppContainer) {}

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    const rawQuery =
      scope && typeof request.query === 'object' && request.query !== null
        ? { ...(request.query as Record<string, unknown>), department: scope }
        : scope
          ? { department: scope }
          : request.query;

    const reqObj =
      rawQuery && typeof rawQuery === 'object' ? (rawQuery as Record<string, unknown>) : {};
    const requestedPage = Math.max(1, Number(reqObj.page) || 1);
    const requestedLimit = Math.min(200, Math.max(1, Number(reqObj.limit) || 50));
    const isLite = reqObj.lite === 'true' || reqObj.lite === '1' || reqObj.lite === true;

    const activeTpl = await this.container.repositories.workSchedules.findActiveTemplateByDepartment(
      scope ?? (typeof reqObj.department === 'string' && reqObj.department.trim() ? reqObj.department.trim() : 'BD'),
    );

    let items;
    let total;
    let page = requestedPage;
    let limit = requestedLimit;

    if (activeTpl) {
      const allRes = await this.container.services.employees.search({
        ...reqObj,
        page: 1,
        limit: 200,
      });
      let templateRows: ParsedWorkScheduleTemplate['rows'] = [];
      try {
        templateRows = (JSON.parse(activeTpl.parsedGridJson) as ParsedWorkScheduleTemplate).rows ?? [];
      } catch {
        templateRows = [];
      }
      const sorted = sortEmployeesByTemplateOrder(allRes.items, templateRows);
      total = allRes.total;
      const offset = (requestedPage - 1) * requestedLimit;
      items = sorted.slice(offset, offset + requestedLimit);
    } else {
      const res = await this.container.services.employees.search(rawQuery);
      items = res.items;
      total = res.total;
      page = res.page;
      limit = res.limit;
    }

    if (isLite) {
      return reply.code(200).send({
        data: items.map((e) => presentEmployee(e)),
        meta: { total, page, limit },
      });
    }

    const empIds = items.map((e) => e.id);
    const [compMap, summariesMap] = await Promise.all([
      this.container.services.overtime.getBalancesMap(empIds),
      this.container.services.balances.listSummariesByEmployeeIds(empIds),
    ]);
    const enriched = items.map((e) =>
      presentEmployee(
        e,
        summariesMap.get(e.id) ?? [],
        undefined,
        compMap.get(e.id),
      ),
    );
    return reply.code(200).send({
      data: enriched,
      meta: { total, page, limit },
    });
  };

  detail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const employee = await this.container.services.employees.getById(id);
    assertDepartmentAccess(request, employee.department);
    const [balances, transactions, compHours, zaloLinks] = await Promise.all([
      this.container.services.balances.listSummaries(id),
      this.container.services.balances.listTransactions(id),
      this.container.services.overtime.getBalance(id),
      this.container.services.employees.listZaloLinksByEmployee(id),
    ]);
    return reply.code(200).send({
      data: presentEmployee(employee, balances, transactions, compHours, zaloLinks),
    });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    let body = request.body;
    if (scope) {
      const obj =
        typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
      const requestedDept = typeof obj.department === 'string' ? obj.department.trim() : undefined;
      if (requestedDept && !sameDepartment(requestedDept, scope)) {
        throw new ForbiddenError(
          'Trưởng phòng chỉ được phép tạo nhân viên thuộc phòng ban của mình.',
          'DEPARTMENT_FORBIDDEN',
        );
      }
      body = { ...obj, department: scope };
    }
    const employee = await this.container.services.employees.create(body, request.actor!);
    const balances = await this.container.services.balances.listSummaries(employee.id);
    const transactions = await this.container.services.balances.listTransactions(employee.id);
    return reply.code(201).send({
      data: presentEmployee(employee, balances, transactions),
    });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const existing = await this.container.services.employees.getById(id);
    assertDepartmentAccess(request, existing.department);

    const scope = getDepartmentScope(request);
    if (scope && typeof request.body === 'object' && request.body !== null) {
      const obj = request.body as Record<string, unknown>;
      if (obj.department !== undefined) {
        const nextDept = typeof obj.department === 'string' ? obj.department : null;
        if (!sameDepartment(nextDept, scope)) {
          throw new ForbiddenError(
            'Trưởng phòng không được phép chuyển nhân viên sang phòng ban khác.',
            'DEPARTMENT_FORBIDDEN',
          );
        }
      }
    }

    const employee = await this.container.services.employees.update(id, request.body, request.actor!);
    const balances = await this.container.services.balances.listSummaries(id);
    return reply.code(200).send({
      data: presentEmployee(employee, balances),
    });
  };

  remove = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const existing = await this.container.services.employees.getById(id);
    assertDepartmentAccess(request, existing.department);
    await this.container.services.employees.delete(id, request.actor!);
    return reply.code(200).send({ ok: true });
  };

  createBalanceYear = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const existing = await this.container.services.employees.getById(id);
    assertDepartmentAccess(request, existing.department);
    const summary = await this.container.services.balances.createYear(
      id,
      request.body,
      request.actor!,
    );
    return reply.code(201).send({
      data: presentBalanceSummary(summary),
    });
  };

  updateBalanceLimits = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id, year } = parseOrThrow(empYearParamSchema, request.params);
    const existing = await this.container.services.employees.getById(id);
    assertDepartmentAccess(request, existing.department);
    const summary = await this.container.services.balances.updateLimits(
      id,
      year,
      request.body,
      request.actor!,
    );
    return reply.code(200).send({
      data: presentBalanceSummary(summary),
    });
  };

  postBalanceTransaction = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id, year } = parseOrThrow(empYearParamSchema, request.params);
    const existing = await this.container.services.employees.getById(id);
    assertDepartmentAccess(request, existing.department);
    const { transaction, summary } = await this.container.services.balances.postManualTransaction(
      id,
      year,
      request.body,
      request.actor!,
    );
    return reply.code(201).send({
      data: {
        transaction: presentTransaction(transaction),
        balance: presentBalanceSummary(summary),
      },
    });
  };
}
