import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContainer } from '../container.js';
import { sameDepartment } from '../domain/department.js';
import { assertDepartmentAccess, getDepartmentScope } from '../security/http-auth.js';
import { idParamSchema, parseOrThrow } from '../validators/common.js';
import { ValidationError } from '../shared/errors.js';

export class OvertimeController {
  constructor(private readonly container: AppContainer) {}

  list = async (request: FastifyRequest, reply: FastifyReply) => {
    const scope = getDepartmentScope(request);
    const { items, total, page, limit } = this.container.services.overtime.listRecords(request.query);
    const scopedItems = scope
      ? items.filter((item) => item.employee && sameDepartment(item.employee.department, scope))
      : items;
    return reply.code(200).send({
      data: scopedItems.map((item) => ({
        id: item.id,
        employeeId: item.employeeId,
        employee: item.employee
          ? {
              id: item.employee.id,
              employeeCode: item.employee.employeeCode,
              fullName: item.employee.fullName,
              teamName: item.employee.teamName,
            }
          : null,
        workDate: item.workDate,
        startTime: item.startTime,
        endTime: item.endTime,
        hours: item.hours,
        workDescription: item.workDescription,
        source: item.source,
        createdAt: item.createdAt,
      })),
      meta: { total: scope ? scopedItems.length : total, page, limit },
    });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const rawRefs = Array.isArray(body.employeeCodes)
      ? body.employeeCodes
      : typeof body.employeeCode === 'string'
        ? [body.employeeCode]
        : [];
    const scope = getDepartmentScope(request);
    const resolvedCodes: string[] = [];

    for (const ref of rawRefs) {
      if (typeof ref !== 'string' || !ref.trim()) continue;
      const resolved = this.container.services.employees.resolveEmployeeByRef(ref.trim());
      if (resolved.status !== 'MATCHED') {
        throw new ValidationError(resolved.message);
      }
      if (scope) {
        assertDepartmentAccess(request, resolved.employee.department);
      }
      resolvedCodes.push(resolved.employee.employeeCode);
    }

    const result = this.container.services.overtime.recordBatch(
      {
        ...body,
        employeeCodes: resolvedCodes.length > 0 ? resolvedCodes : rawRefs,
        source: 'ADMIN',
      },
      request.actor!,
    );
    if (result.succeeded.length === 0 && result.failed.length > 0) {
      throw new ValidationError(result.failed.map((f) => f.reason).join('; '));
    }
    return reply.code(201).send({
      data: {
        succeeded: result.succeeded.map((s) => ({
          employeeId: s.employee.id,
          employeeCode: s.employee.employeeCode,
          fullName: s.employee.fullName,
          record: s.record,
          balance: s.balance,
        })),
        failed: result.failed,
      },
    });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = this.container.services.overtime.getById(id);
    const emp = this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, emp?.department);
    const updated = this.container.services.overtime.updateRecord(id, request.body, request.actor!);
    return reply.code(200).send({
      data: {
        ...updated,
        employee: emp
          ? {
              id: emp.id,
              employeeCode: emp.employeeCode,
              fullName: emp.fullName,
              teamName: emp.teamName,
            }
          : null,
      },
    });
  };

  remove = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const current = this.container.services.overtime.getById(id);
    const emp = this.container.repositories.employees.findById(current.employeeId);
    assertDepartmentAccess(request, emp?.department);
    this.container.services.overtime.deleteRecord(id, request.actor!);
    return reply.code(200).send({ ok: true });
  };

  employeeDetail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const emp = this.container.repositories.employees.findById(id);
    if (emp) assertDepartmentAccess(request, emp.department);
    const detail = this.container.services.overtime.getEmployeeCompHourDetail(id);
    return reply.code(200).send({ data: detail });
  };

  adjustEmployee = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const emp = this.container.repositories.employees.findById(id);
    if (emp) assertDepartmentAccess(request, emp.department);
    const result = this.container.services.overtime.adjustCompHours(id, request.body, request.actor!);
    return reply.code(201).send({ data: result });
  };
}
