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
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { IdentityService } from '../identity/identity.service';
import { Public } from '../../common/decorators/public.decorator';
import { PlaylistsService } from './playlists.service';
import { CreatePlaylistDto } from './dto/create-playlist.dto';
import { UpdatePlaylistDto } from './dto/update-playlist.dto';
import { AddPlaylistItemDto } from './dto/add-playlist-item.dto';
import { ReorderPlaylistDto } from './dto/reorder-playlist.dto';
import { CopyPlaylistDto } from './dto/copy-playlist.dto';

@Controller('playlists')
export class PlaylistsController {
  constructor(
    private readonly playlists: PlaylistsService,
    private readonly identity: IdentityService,
    private readonly config: ConfigService,
  ) {}

  @Get()
  async list(@Req() request: Request) {
    return this.playlists.listMine(await this.userId(request));
  }

  @Post()
  async create(@Req() request: Request, @Body() dto: CreatePlaylistDto) {
    return this.playlists.create(await this.userId(request), dto);
  }

  @Post('copy/:slug')
  async copyPublic(
    @Req() request: Request,
    @Param('slug') slug: string,
    @Body() dto: CopyPlaylistDto,
  ) {
    return this.playlists.copyPublic(await this.userId(request), slug, dto.name);
  }

  @Get('recommendations')
  async recommendations(
    @Req() request: Request,
    @Query('genre') genre?: string,
    @Query('sort') sort?: 'popular' | 'recent',
    @Query('surprise') surprise?: string,
  ) {
    return this.playlists.recommendations(
      await this.userId(request),
      genre,
      sort === 'recent' ? 'recent' : 'popular',
      surprise === 'true',
    );
  }

  @Get(':id')
  async get(@Req() request: Request, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.playlists.getMine(await this.userId(request), id);
  }

  @Patch(':id')
  async update(
    @Req() request: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePlaylistDto,
  ) {
    return this.playlists.update(await this.userId(request), id, dto);
  }

  @Delete(':id')
  async remove(@Req() request: Request, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.playlists.remove(await this.userId(request), id);
  }

  @Post(':id/items')
  async addItem(
    @Req() request: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AddPlaylistItemDto,
  ) {
    return this.playlists.addItem(await this.userId(request), id, dto);
  }

  @Delete(':id/items/:beatId')
  async removeItem(
    @Req() request: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('beatId', new ParseUUIDPipe()) beatId: string,
  ) {
    return this.playlists.removeItem(await this.userId(request), id, beatId);
  }

  @Patch(':id/items/reorder')
  async reorder(
    @Req() request: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReorderPlaylistDto,
  ) {
    return this.playlists.reorder(await this.userId(request), id, dto);
  }

  private userId(request: Request) {
    const token = request.cookies?.[this.config.getOrThrow<string>('auth.sessionCookieName')];
    if (!token) throw new UnauthorizedException('Sesión requerida');
    return this.identity.userFromToken(token).then((user) => user.id);
  }
}

@Controller('public/playlists')
export class PublicPlaylistsController {
  constructor(private readonly playlists: PlaylistsService) {}

  @Public()
  @Get('producer/:handle')
  listByProducer(@Param('handle') handle: string) {
    return this.playlists.listPublicByOwner(handle);
  }

  @Public()
  @Get()
  list() {
    return this.playlists.listPublicIndex();
  }

  @Public()
  @Get(':slug')
  get(@Param('slug') slug: string) {
    return this.playlists.getPublic(slug);
  }
}
