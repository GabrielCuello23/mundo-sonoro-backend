import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { CreateOfferDto } from './dto/create-offer.dto';
import { CreateOfferMessageDto } from './dto/create-offer-message.dto';
import { RespondOfferDto } from './dto/respond-offer.dto';
import { OffersService } from './offers.service';

@Controller('offers')
export class NegotiationsController {
  constructor(private readonly offers: OffersService) {}

  @Post()
  @Roles(UserRole.BUYER)
  create(@Req() request: AuthenticatedRequest, @Body() dto: CreateOfferDto) {
    return this.offers.createOffer(request.user!.id, dto);
  }

  @Get()
  @Roles(UserRole.BUYER, UserRole.PRODUCER)
  list(@Req() request: AuthenticatedRequest) {
    return this.offers.listNegotiations(request.user!.id, request.user!.role);
  }

  @Get(':id')
  @Roles(UserRole.BUYER, UserRole.PRODUCER)
  get(@Req() request: AuthenticatedRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.offers.getNegotiation(request.user!.id, id);
  }

  @Post(':id/respond')
  @Roles(UserRole.BUYER, UserRole.PRODUCER)
  respond(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RespondOfferDto,
  ) {
    return this.offers.respondToOffer(request.user!.id, id, dto);
  }

  @Post(':id/messages')
  @Roles(UserRole.BUYER, UserRole.PRODUCER)
  message(
    @Req() request: AuthenticatedRequest,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateOfferMessageDto,
  ) {
    return this.offers.addOfferMessage(request.user!.id, id, dto);
  }
}
