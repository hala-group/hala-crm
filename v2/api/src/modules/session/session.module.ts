import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { DatabaseModule } from '../../database';
import { DomainMember } from '../domains/entities/domain-member.entity';
import { User } from '../users/entities/user.entity';
import { SessionService } from './session.service';

@Global()
@Module({
  imports: [
    DatabaseModule.forFeature([User, DomainMember]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('jwt.secret'),
        signOptions: { expiresIn: configService.getOrThrow<string>('jwt.expiresIn') as any },
      }),
    }),
  ],
  providers: [SessionService],
  exports: [SessionService, JwtModule],
})
export class SessionModule {}
