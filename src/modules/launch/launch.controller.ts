import { Body, Controller, Get, Patch, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JoinLaunchWaitlistDto } from './dto/join-launch-waitlist.dto';
import { SendLaunchAnnouncementDto } from './dto/send-launch-announcement.dto';
import { UpdateLaunchSettingsDto } from './dto/update-launch-settings.dto';
import { LaunchService } from './launch.service';

@Controller('launch')
export class LaunchController {
  constructor(private readonly launch: LaunchService) {}

  @Public({ session: false })
  @Get()
  getPublicSettings() {
    return this.launch.getPublicSettings();
  }

  @Public({ session: false })
  @Post('waitlist')
  joinWaitlist(@Body() dto: JoinLaunchWaitlistDto) {
    return this.launch.joinWaitlist(dto);
  }

  @Get('waitlist')
  @Roles(UserRole.SUPERADMIN)
  listWaitlist(@Query() query: Record<string, string | undefined>) {
    return this.launch.listWaitlist(query);
  }

  @Patch('settings')
  @Roles(UserRole.SUPERADMIN)
  updateSettings(@Body() dto: UpdateLaunchSettingsDto) {
    return this.launch.updateSettings(dto.launchAt);
  }

  @Post('announcements')
  @Roles(UserRole.SUPERADMIN)
  sendAnnouncement(@Body() dto: SendLaunchAnnouncementDto) {
    return this.launch.sendAnnouncement(dto);
  }
}
