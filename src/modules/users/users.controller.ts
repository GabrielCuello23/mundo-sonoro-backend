import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { FileAssetKind, UserRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { IdentityService } from '../identity/identity.service';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { GrantFreeAccessDto } from './dto/grant-free-access.dto';
import { ListUsersDto } from './dto/list-users.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreateUploadIntentDto } from '../files/dto/create-upload-intent.dto';
import { FilesService } from '../files/files.service';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { SavedSearchesDto } from './dto/saved-searches.dto';

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
    private readonly files: FilesService,
  ) {}

  @Get()
  @Roles(UserRole.SUPERADMIN)
  async listUsers(@Req() request: Request, @Query() query: ListUsersDto) {
    await this.userId(request);
    return this.users.listUsers(query);
  }

  @Get('producers')
  @Roles(UserRole.SUPERADMIN, UserRole.STAFF)
  async listProducers(@Req() request: Request, @Query() query: ListUsersDto) {
    await this.userId(request);
    return this.users.listProducers(query);
  }

  @Get('producers/analytics')
  @Roles(UserRole.SUPERADMIN, UserRole.STAFF)
  async producerAnalytics(@Req() request: Request) {
    await this.userId(request);
    return this.users.getProducerAnalytics();
  }

  @Get('me')
  async getProfile(@Req() request: Request) {
    return this.users.getProfile(await this.userId(request));
  }

  @Get('me/saved-searches')
  async getSavedSearches(@Req() request: Request) {
    return this.users.getSavedSearches(await this.userId(request));
  }

  @Patch('me/saved-searches')
  async saveSearches(@Req() request: Request, @Body() dto: SavedSearchesDto) {
    return this.users.saveSearches(await this.userId(request), dto.searches);
  }

  @Patch('me')
  async updateProfile(@Req() request: Request, @Body() dto: UpdateProfileDto) {
    return this.users.updateProfile(await this.userId(request), dto);
  }

  @Post('me/avatar/upload-intents')
  async createAvatarUploadIntent(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateUploadIntentDto,
  ) {
    return this.files.createUploadIntent(await this.userId(request), {
      ...dto,
      kind: FileAssetKind.IMAGE,
    });
  }

  @Post('me/avatar/:id/complete')
  async completeAvatarUpload(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.files.completeUpload(await this.userId(request), id);
  }

  @Patch(':id/role')
  @Roles(UserRole.SUPERADMIN)
  async updateRole(
    @Req() request: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateUserRoleDto,
  ) {
    return this.users.updateRole(await this.userId(request), id, dto.role);
  }

  @Patch(':id/status')
  @Roles(UserRole.SUPERADMIN)
  async updateStatus(
    @Req() request: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.users.updateStatus(await this.userId(request), id, dto.isActive);
  }

  @Patch(':id/free-access')
  @Roles(UserRole.SUPERADMIN)
  async grantFreeAccess(
    @Req() request: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: GrantFreeAccessDto,
  ) {
    return this.users.grantFreeAccess(await this.userId(request), id, dto.months);
  }

  @Delete(':id/free-access')
  @Roles(UserRole.SUPERADMIN)
  async revokeFreeAccess(@Req() request: Request, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.users.revokeFreeAccess(await this.userId(request), id);
  }

  private async userId(request: Request) {
    const token = request.cookies?.[this.config.getOrThrow<string>('auth.sessionCookieName')];
    if (!token) throw new UnauthorizedException('Sesión requerida');
    return (await this.identity.userFromToken(token)).id;
  }
}
