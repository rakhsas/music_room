import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { UsersModule } from '../users/users.module';
import { JamendoService } from './jamendo.service';
import { MusicController } from './music.controller';
import { DeezerService } from './deezer.service';

@Module({
  imports: [HttpModule, UsersModule],
  controllers: [MusicController],
  providers: [JamendoService, DeezerService],
  exports: [JamendoService, DeezerService],
})
export class MusicModule {}
