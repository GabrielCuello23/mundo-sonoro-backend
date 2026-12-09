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
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { Public } from '../../common/decorators/public.decorator';
import { PlaylistsService } from './playlists.service';
import { CreatePlaylistDto } from './dto/create-playlist.dto';
import { UpdatePlaylistDto } from './dto/update-playlist.dto';
import { AddPlaylistItemDto } from './dto/add-playlist-item.dto';
import { ReorderPlaylistDto } from './dto/reorder-playlist.dto';
import { CopyPlaylistDto } from './dto/copy-playlist.dto';

@Controller('playlists')
export class PlaylistsController {
  constructor(private readonly playlists: PlaylistsService) {}

  @Get()
  async list(@Req() request: AuthenticatedRequest) {
    return this.playlists.listMine(await this.userId(request));
  }

  @Post()
  async create(@Req() request: AuthenticatedRequest, @Body() dto: CreatePlaylistDto) {
    return this.playlists.create(await this.userId(request), dto);
  }

  @Post('copy/:slug')
  async copyPublic(
    @Req() request: AuthenticatedRequest,
    @Param('slug') slug: string,
    @Body() dto: CopyPlaylistDto,
  ) {
    return this.playlists.copyPublic(await this.userId(request), slug, dto.name);
  }

  @Get('recommendations')
  async recommendations(
    @Req() request: AuthenticatedRequest,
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
  async get(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.playlists.getMine(await this.userId(request), id);
  }

  @Patch(':id')
  async update(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePlaylistDto,
  ) {
    return this.playlists.update(await this.userId(request), id, dto);
  }

  @Delete(':id')
  async remove(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.playlists.remove(await this.userId(request), id);
  }

  @Post(':id/items')
  async addItem(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AddPlaylistItemDto,
  ) {
    return this.playlists.addItem(await this.userId(request), id, dto);
  }

  @Delete(':id/items/:beatId')
  async removeItem(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('beatId', new ParseUUIDPipe()) beatId: string,
  ) {
    return this.playlists.removeItem(await this.userId(request), id, beatId);
  }

  @Patch(':id/items/reorder')
  async reorder(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReorderPlaylistDto,
  ) {
    return this.playlists.reorder(await this.userId(request), id, dto);
  }

  private userId(request: AuthenticatedRequest) {
    if (!request.user) throw new UnauthorizedException('Sesión requerida');
    return request.user.id;
  }
}

@Controller('public/playlists')
export class PublicPlaylistsController {
  constructor(private readonly playlists: PlaylistsService) {}

  @Public({ session: false })
  @Get('producer/:handle')
  listByProducer(@Param('handle') handle: string) {
    return this.playlists.listPublicByOwner(handle);
  }

  @Public({ session: false })
  @Get()
  list() {
    return this.playlists.listPublicIndex();
  }

  @Public({ session: false })
  @Get(':slug')
  get(@Param('slug') slug: string) {
    return this.playlists.getPublic(slug);
  }
}
