import { IsUUID } from 'class-validator';

export class AddPlaylistItemDto {
  @IsUUID()
  beatId!: string;
}
