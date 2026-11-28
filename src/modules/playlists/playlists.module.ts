import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { FilesModule } from '../files/files.module';
import { IdentityModule } from '../identity/identity.module';
import { PlaylistsController, PublicPlaylistsController } from './playlists.controller';
import { PlaylistsService } from './playlists.service';

@Module({
  imports: [ConfigModule, IdentityModule, FilesModule],
  controllers: [PlaylistsController, PublicPlaylistsController],
  providers: [PlaylistsService],
})
export class PlaylistsModule {}
