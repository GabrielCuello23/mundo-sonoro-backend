import { ArrayNotEmpty, IsArray, IsUUID } from 'class-validator';

export class ReorderPlaylistDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  beatIds!: string[];
}
