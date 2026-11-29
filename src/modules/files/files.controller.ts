import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { CreateUploadIntentDto } from './dto/create-upload-intent.dto';
import { FilesService } from './files.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { ListQueryDto } from '../../common/dto/list-query.dto';

@Controller('files')
@Roles(UserRole.BUYER, UserRole.PRODUCER, UserRole.SUPERADMIN)
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('upload-intents')
  async createUploadIntent(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateUploadIntentDto,
  ) {
    return this.files.createUploadIntent(request.user!.id, dto);
  }

  @Post(':id/complete')
  async completeUpload(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.files.completeUpload(request.user!.id, id);
  }

  @Get(':id')
  async get(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.files.get(request.user!.id, id);
  }

  @Get()
  async list(@Req() request: AuthenticatedRequest, @Query() query: ListQueryDto) {
    return this.files.list(request.user!.id, query.page, query.pageSize);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.files.remove(request.user!.id, id);
  }
}
