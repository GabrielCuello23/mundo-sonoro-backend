import { BadRequestException, Injectable, ParseUUIDPipe } from '@nestjs/common';

@Injectable()
export class ParseEntityUuidPipe extends ParseUUIDPipe {
  constructor() {
    super({
      version: '4',
      exceptionFactory: (error) => new BadRequestException(`Identificador inválido: ${error}`),
    });
  }
}
