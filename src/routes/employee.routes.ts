import type { FastifyInstance } from 'fastify';
import type { AppContainer } from '../container.js';
import { EmployeeController } from '../controllers/employee.controller.js';
import { createRequireAdminHook } from '../security/http-auth.js';

export function registerEmployeeRoutes(app: FastifyInstance, container: AppContainer): void {
  const controller = new EmployeeController(container);
  const requireAdmin = createRequireAdminHook(container.services.auth);

  app.register(async (scope) => {
    scope.addHook('preHandler', requireAdmin);

    scope.get('/api/employees', controller.list);
    scope.get('/api/employees/:id', controller.detail);
    scope.post('/api/employees', controller.create);
    scope.put('/api/employees/:id', controller.update);
    scope.patch('/api/employees/:id', controller.update);
    scope.delete('/api/employees/:id', controller.remove);

    // Per-year leave balance configuration & manual ledger transactions
    scope.post('/api/employees/:id/balances', controller.createBalanceYear);
    scope.patch('/api/employees/:id/balances/:year', controller.updateBalanceLimits);
    scope.put('/api/employees/:id/balances/:year', controller.updateBalanceLimits);
    scope.post('/api/employees/:id/balances/:year/transactions', controller.postBalanceTransaction);
  });
}
