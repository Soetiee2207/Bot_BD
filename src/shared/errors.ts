/**
 * Application error hierarchy. Every error thrown by services/validators that is
 * meant to reach the client must be an AppError so the HTTP layer can map it to
 * a stable `{ error: { code, message, details } }` response.
 */
export type ErrorDetails = Record<string, unknown> | unknown[] | undefined;

export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 500,
    public readonly details?: ErrorDetails,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: ErrorDetails, code = 'VALIDATION_ERROR') {
    super(code, message, 400, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, code = 'NOT_FOUND') {
    super(code, message, 404);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code = 'CONFLICT', details?: ErrorDetails) {
    super(code, message, 409, details);
  }
}

/** Business rule violation that is not a malformed input (e.g. insufficient balance). */
export class BusinessRuleError extends AppError {
  constructor(message: string, code: string, details?: ErrorDetails) {
    super(code, message, 422, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Chưa đăng nhập hoặc phiên đã hết hạn.', code = 'UNAUTHORIZED') {
    super(code, message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Không có quyền thực hiện thao tác này.', code = 'FORBIDDEN') {
    super(code, message, 403);
  }
}

export class LockedError extends AppError {
  constructor(message = 'Dữ liệu đã bị khóa và không thể chỉnh sửa.', code = 'LOCKED', details?: ErrorDetails) {
    super(code, message, 423, details);
  }
}
