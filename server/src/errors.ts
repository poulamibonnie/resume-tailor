export class AppError extends Error {
  code: string;
  http: number;
  retryable: boolean;
  constructor(code: string, message: string, http = 400, retryable = false) {
    super(message);
    this.code = code;
    this.http = http;
    this.retryable = retryable;
  }
}
