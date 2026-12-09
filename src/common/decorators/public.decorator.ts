import { applyDecorators, SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
export const PUBLIC_SESSION_KEY = 'publicSession';
export const Public = (options: { session?: boolean } = {}) =>
  applyDecorators(
    SetMetadata(IS_PUBLIC_KEY, true),
    SetMetadata(PUBLIC_SESSION_KEY, options.session !== false),
  );
