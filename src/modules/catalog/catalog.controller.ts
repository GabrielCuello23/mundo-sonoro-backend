import { PublicPageQueryDto } from '../../common/dto/public-page-query.dto';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { CatalogService } from './catalog.service';
import { CreateBeatDto } from './dto/create-beat.dto';
import { UpdateBeatStatusDto } from './dto/update-beat-status.dto';
import { UpdateBeatDto } from './dto/update-beat.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { ToggleBeatLikeDto } from './dto/toggle-beat-like.dto';
import { FreeDownloadDto } from './dto/free-download.dto';
import { TrackBeatEventDto } from './dto/track-beat-event.dto';
import { AttachBeatFileDto } from './dto/attach-beat-file.dto';
import { ListPublicCatalogDto } from './dto/list-public-catalog.dto';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { ListQueryDto } from '../../common/dto/list-query.dto';
import { CreateBeatCommentDto } from './dto/create-beat-comment.dto';
import { ToggleBeatCommentLikeDto } from './dto/toggle-beat-comment-like.dto';
import { ListBeatCommentsDto } from './dto/list-beat-comments.dto';
import {
  ProducerEngagementQueryDto,
  SetProducerEngagementDto,
} from './dto/producer-engagement.dto';

@Controller('beats')
@Roles(UserRole.PRODUCER, UserRole.SUPERADMIN)
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Post()
  async create(@Req() request: AuthenticatedRequest, @Body() dto: CreateBeatDto) {
    return this.catalog.create(await this.userId(request), dto);
  }

  @Get('mine')
  async listMine(@Req() request: AuthenticatedRequest, @Query() query: ListQueryDto) {
    return this.catalog.listMine(await this.userId(request), query.page, query.pageSize);
  }

  @Get('mine/:id')
  async getMine(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.catalog.getMine(await this.userId(request), id);
  }

  @Patch(':id')
  async update(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateBeatDto,
  ) {
    return this.catalog.update(await this.userId(request), id, dto);
  }

  @Patch(':id/status')
  async updateStatus(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateBeatStatusDto,
  ) {
    return this.catalog.updateStatus(await this.userId(request), id, dto.status, dto.scheduledAt);
  }

  @Post(':id/files')
  async attachFile(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AttachBeatFileDto,
  ) {
    return this.catalog.attachFile(await this.userId(request), id, dto);
  }

  @Get(':id/files')
  async listFiles(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.catalog.listFiles(await this.userId(request), id);
  }

  private async userId(request: AuthenticatedRequest): Promise<string> {
    if (!request.user) throw new UnauthorizedException('Sesión requerida');
    return request.user.id;
  }
}

@Controller('public/producers')
export class PublicProducerController {
  constructor(private readonly catalog: CatalogService) {}

  @Public({ session: false })
  @Get()
  listPublicHandles() {
    return this.catalog.listPublicProducerHandles();
  }

  @Public()
  @Get('engagement')
  getEngagements(@Req() request: AuthenticatedRequest, @Query() query: ProducerEngagementQueryDto) {
    return this.catalog.getProducerEngagements(
      query.handles?.split(',').filter(Boolean) ?? [],
      query.visitorId,
      request.user?.id,
    );
  }

  @Public()
  @Get(':handle/engagement')
  getEngagement(
    @Req() request: AuthenticatedRequest,
    @Param('handle') handle: string,
    @Query() query: ProducerEngagementQueryDto,
  ) {
    return this.catalog.getProducerEngagements([handle], query.visitorId, request.user?.id);
  }

  @Public()
  @Patch(':handle/engagement')
  setEngagement(
    @Req() request: AuthenticatedRequest,
    @Param('handle') handle: string,
    @Body() dto: SetProducerEngagementDto,
  ) {
    const { visitorId, ...changes } = dto;
    return this.catalog.setProducerEngagement(handle, visitorId, request.user?.id, changes);
  }

  @Public({ session: false })
  @Get('landing-domain/authorize')
  async authorizeLandingDomain(@Query('domain') domain: string) {
    if (typeof domain !== 'string' || !(await this.catalog.isEnabledLandingDomain(domain))) {
      throw new UnauthorizedException('Dominio de landing no habilitado.');
    }
    return { authorized: true };
  }

  @Public({ session: false })
  @Get(':handle/catalog-options')
  options(@Param('handle') handle: string, @Query() query: PublicPageQueryDto) {
    return this.catalog.publicProducerOptions(handle, query.page, query.pageSize);
  }

  @Public({ session: false })
  @Get(':handle')
  getStore(@Param('handle') handle: string) {
    return this.catalog.getPublicProducer(handle);
  }

  @Public()
  @Post(':handle/favorite')
  toggleFavorite(@Req() request: AuthenticatedRequest, @Param('handle') handle: string) {
    if (!request.user)
      throw new UnauthorizedException(
        'Registrate o iniciá sesión para guardar productores favoritos.',
      );
    return this.catalog.toggleProducerFavorite(handle, request.user.id);
  }

  @Public()
  @Post(':handle/follow')
  toggleFollow(@Req() request: AuthenticatedRequest, @Param('handle') handle: string) {
    if (!request.user)
      throw new UnauthorizedException('Registrate o iniciá sesión para seguir productores.');
    return this.catalog.toggleProducerFollow(handle, request.user.id);
  }
}

@Controller('public/catalog')
export class PublicCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Public()
  @Get('liked-beats')
  listLikedBeats(@Req() request: AuthenticatedRequest, @Query() query: ProducerEngagementQueryDto) {
    return this.catalog.listLikedBeatIds(query.visitorId, request.user?.id);
  }

  @Public({ session: false })
  @Get('facets')
  facets(@Query() query: ListPublicCatalogDto) {
    return this.catalog.publicFacets(query.ownerId);
  }

  @Public({ session: false })
  @Get('beats/:id')
  getBeat(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.catalog.getPublicBeat(id);
  }

  @Public()
  @Get('beats/:id/comments')
  listComments(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: ListBeatCommentsDto,
  ) {
    return this.catalog.listComments(id, query.visitorId, request.user?.id, query);
  }

  @Public()
  @Post('beats/:id/comments')
  createComment(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateBeatCommentDto,
  ) {
    return this.catalog.createComment(id, dto, request.user?.id);
  }

  @Public()
  @Post('beats/:id/comments/:commentId/like')
  toggleCommentLike(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('commentId', new ParseUUIDPipe()) commentId: string,
    @Body() dto: ToggleBeatCommentLikeDto,
  ) {
    return this.catalog.toggleCommentLike(id, commentId, dto.visitorId, request.user?.id);
  }

  @Public({ session: false })
  @Get()
  list(@Query() query: ListPublicCatalogDto) {
    return this.catalog.listPublicBeats(query);
  }

  @Public()
  @Post('beats/:id/like')
  toggleLike(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ToggleBeatLikeDto,
  ) {
    return this.catalog.toggleLike(id, dto.visitorId, request.user?.id);
  }

  @Public({ session: false })
  @Post('beats/:id/events')
  trackEvent(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: TrackBeatEventDto) {
    return this.catalog.trackEvent(id, dto);
  }

  @Public({ session: false })
  @Post('beats/:id/free-download')
  freeDownload(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: FreeDownloadDto) {
    return this.catalog.requestFreeDownload(id, dto.name, dto.email);
  }
}
