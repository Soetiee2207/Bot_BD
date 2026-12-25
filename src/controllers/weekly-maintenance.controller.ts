import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { isoDateSchema, parseOrThrow } from '../validators/common.js';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const viewQuerySchema = z.object({
  department: z.string().trim().max(100).optional(),
  startDate: isoDateSchema.optional(),
});

const uploadTemplateSchema = z.object({
  department: z.string().trim().max(100).optional(),
  name: z.string().trim().max(150).optional(),
  fileName: z.string().trim().min(1, 'Tên file là bắt buộc.').max(255),
  contentBase64: z.string().min(1, 'Nội dung file Excel là bắt buộc.'),
});

const generateBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  startDate: isoDateSchema.optional(),
  mode: z.enum(['AUTO', 'AI', 'RULE']).optional().default('AUTO'),
});

const dayMarkSchema = z.union([z.literal(0), z.literal(1)]);

const markStateSchema = z.object({
  days: z.array(dayMarkSchema).length(7),
  note: z.string().max(1000).default(''),
  assignee: z.string().max(150).optional(),
  expectedCompletion: z.string().max(100).optional(),
});

const saveStateBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  startDate: isoDateSchema.optional(),
  state: z.object({
    extraTasks: z.array(
      z.object({
        id: z.string().min(1).max(64),
        taskName: z.string().trim().min(1).max(300),
        days: z.array(dayMarkSchema).length(7),
        assignee: z.string().max(150).default(''),
        note: z.string().max(1000).default(''),
        expectedCompletion: z.string().max(100).optional(),
      }),
    ),
    routineMarks: z.record(z.string(), markStateSchema),
    fiveSMarks: z.record(z.string(), markStateSchema),
    machineIssues: z.array(
      z.object({
        id: z.string().min(1).max(64),
        content: z.string().max(500),
        assignee: z.string().max(150).optional(),
        note: z.string().max(500).optional(),
      }),
    ),
    trainings: z.array(
      z.object({
        id: z.string().min(1).max(64),
        content: z.string().max(500),
        assignee: z.string().max(150).optional(),
        note: z.string().max(500).optional(),
      }),
    ),
    unmappedEntries: z.array(
      z.object({
        reportDate: z.string(),
        teamKey: z.string(),
        content: z.string(),
        completionPct: z.string().nullable(),
        reason: z.string().optional(),
      }),
    ),
  }),
});

export class WeeklyMaintenanceController {
  constructor(private readonly container: AppContainer) {}

  getView = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(viewQuerySchema, request.query);
    const data = await this.container.services.weeklyMaintenance.getWeekView({
      department: query.department,
      startDate: query.startDate,
    });
    return reply.code(200).send({ data });
  };

  uploadTemplate = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(uploadTemplateSchema, request.body);
    const data = await this.container.services.weeklyMaintenance.uploadTemplate(
      body,
      request.actor!,
    );
    return reply.code(201).send({ data });
  };

  generate = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(generateBodySchema, request.body);
    const data = await this.container.services.weeklyMaintenance.generateWeek(
      body,
      request.actor!,
    );
    return reply.code(200).send({ data });
  };

  saveState = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = parseOrThrow(saveStateBodySchema, request.body);
    const data = await this.container.services.weeklyMaintenance.saveState(body, request.actor!);
    return reply.code(200).send({ data });
  };

  exportExcel = async (request: FastifyRequest, reply: FastifyReply) => {
    const query = parseOrThrow(viewQuerySchema, request.query);
    const file = await this.container.services.weeklyMaintenance.exportExcel({
      department: query.department,
      startDate: query.startDate,
    });
    return reply
      .code(200)
      .header('Content-Type', XLSX_MIME_TYPE)
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .header('Content-Length', String(file.buffer.length))
      .send(file.buffer);
  };
}
