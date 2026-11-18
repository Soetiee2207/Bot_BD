import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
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
    const { items, total, page, limit } = this.container.services.employees.search(request.query);
    const enriched = items.map((e) =>
      presentEmployee(e, this.container.services.balances.listSummaries(e.id)),
    );
    return reply.code(200).send({
      data: enriched,
      meta: { total, page, limit },
    });
  };

  detail = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const employee = this.container.services.employees.getById(id);
    const balances = this.container.services.balances.listSummaries(id);
    const transactions = this.container.services.balances.listTransactions(id);
    return reply.code(200).send({
      data: presentEmployee(employee, balances, transactions),
    });
  };

  create = async (request: FastifyRequest, reply: FastifyReply) => {
    const employee = this.container.services.employees.create(request.body, request.actor!);
    const balances = this.container.services.balances.listSummaries(employee.id);
    const transactions = this.container.services.balances.listTransactions(employee.id);
    return reply.code(201).send({
      data: presentEmployee(employee, balances, transactions),
    });
  };

  update = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const employee = this.container.services.employees.update(id, request.body, request.actor!);
    const balances = this.container.services.balances.listSummaries(id);
    return reply.code(200).send({
      data: presentEmployee(employee, balances),
    });
  };

  createBalanceYear = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = parseOrThrow(idParamSchema, request.params);
    const summary = this.container.services.balances.createYear(id, request.body, request.actor!);
    return reply.code(201).send({
      data: presentBalanceSummary(summary),
    });
  };

  updateBalanceLimits = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id, year } = parseOrThrow(empYearParamSchema, request.params);
    const summary = this.container.services.balances.updateLimits(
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
    const { transaction, summary } = this.container.services.balances.postManualTransaction(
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
