import { Module } from '@nestjs/common';
import { AccountCleanupService } from './account-cleanup.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [UsersController],
  providers: [UsersService, AccountCleanupService],
  exports: [UsersService],
})
export class UsersModule {}
