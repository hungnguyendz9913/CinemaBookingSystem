export class AppError extends Error {
  /**
   * @param {{
   *   statusCode: number,
   *   code: string,
   *   message: string,
   *   details?: Array<{ field: string, message: string }>,
   *   headers?: Record<string, string>,
   * }} options
   */
  constructor({ statusCode, code, message, details, headers }) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}
