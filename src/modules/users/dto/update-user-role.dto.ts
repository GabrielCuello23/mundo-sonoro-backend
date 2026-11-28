import { IsIn } from 'class-validator';
import { UserRole } from '@prisma/client';

export class UpdateUserRoleDto {
  @IsIn([UserRole.BUYER, UserRole.PRODUCER, UserRole.STAFF, UserRole.SUPERADMIN])
  role!: UserRole;
}
