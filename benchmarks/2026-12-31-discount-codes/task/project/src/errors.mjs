export const ERROR_CODES = ['PRODUCT_UNKNOWN', 'QUANTITY_INVALID', 'LINE_MISSING', 'FILE_VERSION', 'COMMAND_UNKNOWN'];

export class AppError extends Error {
  constructor(code, message) {
    if (!ERROR_CODES.includes(code)) throw new TypeError(`Unlisted error code: ${code}`);
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}
