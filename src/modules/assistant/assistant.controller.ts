import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../common/guards/session.guard';
import { SendAssistantMessageDto } from './dto/send-message.dto';
import { AssistantService } from './assistant.service';

@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Get('conversations')
  listConversations(@Req() request: AuthenticatedRequest) {
    return this.assistant.listConversations(request.user!.id);
  }

  @Get('conversations/:id')
  getConversation(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.assistant.getConversation(request.user!.id, id);
  }

  @Post('messages')
  sendMessage(@Req() request: AuthenticatedRequest, @Body() dto: SendAssistantMessageDto) {
    return this.assistant.sendMessage(request.user!, dto);
  }
}
