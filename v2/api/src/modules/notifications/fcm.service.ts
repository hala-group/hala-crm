import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { In, InjectRepository, Repository } from '../../database';
import { initializeApp, getApps, cert, App } from 'firebase-admin/app';
import { getMessaging, MulticastMessage } from 'firebase-admin/messaging';
import * as fs from 'fs';
import * as path from 'path';
import { DeviceToken } from './entities/device-token.entity';

export interface PushNotificationPayload {
  title: string;
  body?: string;
  data?: Record<string, string>;
}

@Injectable()
export class FcmService implements OnModuleInit {
  private readonly logger = new Logger(FcmService.name);
  private firebaseApp: App | null = null;
  private isInitialized = false;

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(DeviceToken)
    private readonly deviceTokenRepository: Repository<DeviceToken>,
  ) {}

  onModuleInit() {
    this.initializeFirebase();
  }

  private initializeFirebase() {
    try {
      const existingApps = getApps();
      if (existingApps.length > 0) {
        this.firebaseApp = existingApps[0];
        this.isInitialized = true;
        this.logger.log('Firebase Admin already initialized');
        return;
      }

      // Check for service account JSON in env variable or file
      const serviceAccountEnv = this.configService.get<string>('FIREBASE_SERVICE_ACCOUNT');
      const serviceAccountPath = this.configService.get<string>('FIREBASE_SERVICE_ACCOUNT_PATH');

      let credentialObj: any = null;

      if (serviceAccountEnv) {
        try {
          credentialObj = cert(JSON.parse(serviceAccountEnv));
        } catch {
          if (fs.existsSync(serviceAccountEnv)) {
            credentialObj = cert(serviceAccountEnv);
          }
        }
      } else if (serviceAccountPath && fs.existsSync(serviceAccountPath)) {
        credentialObj = cert(serviceAccountPath);
      } else {
        // Check standard local path in backend directory
        const localPath = path.resolve(process.cwd(), 'firebase-service-account.json');
        if (fs.existsSync(localPath)) {
          credentialObj = cert(localPath);
        }
      }

      if (credentialObj) {
        this.firebaseApp = initializeApp({
          credential: credentialObj,
        });
        this.isInitialized = true;
        this.logger.log('Firebase Admin successfully initialized for Push Notifications');
      } else {
        this.logger.warn(
          'Firebase Admin service account not found. To enable cloud push notifications, provide FIREBASE_SERVICE_ACCOUNT in .env or place firebase-service-account.json in the backend root.'
        );
      }
    } catch (error) {
      this.logger.error('Failed to initialize Firebase Admin:', error);
    }
  }

  async sendToUser(
    tenantId: string,
    userId: string,
    payload: PushNotificationPayload,
  ): Promise<void> {
    if (!this.isInitialized || !this.firebaseApp) {
      this.logger.debug(
        `Firebase Admin not active. Skipping push notification to user ${userId} [${payload.title}]`,
      );
      return;
    }

    try {
      const activeTokens = await this.deviceTokenRepository.find({
        where: {
          tenant_id: tenantId,
          user_id: userId,
          is_active: true,
        },
      });

      if (!activeTokens || activeTokens.length === 0) {
        return;
      }

      const tokens = activeTokens.map((t) => t.token);

      const message: MulticastMessage = {
        tokens,
        notification: {
          title: payload.title,
          body: payload.body || '',
        },
        data: payload.data || {},
        android: {
          priority: 'high',
          notification: {
            sound: 'default',
            clickAction: 'FCM_PLUGIN_ACTIVITY',
            icon: 'ic_launcher',
          },
        },
        webpush: {
          notification: {
            title: payload.title,
            body: payload.body || '',
            icon: '/favicon.svg',
            badge: '/favicon.svg',
            dir: 'rtl',
            lang: 'ar',
          },
          fcmOptions: {
            link: '/',
          },
        },
      };

      const messaging = getMessaging(this.firebaseApp);
      const response = await messaging.sendEachForMulticast(message);
      this.logger.log(
        `FCM push sent to user ${userId}: ${response.successCount} successful, ${response.failureCount} failed`,
      );

      // Clean up invalid / unregistered tokens
      if (response.failureCount > 0) {
        const tokensToDeactivate: string[] = [];
        response.responses.forEach((resp: any, idx: number) => {
          if (!resp.success && resp.error) {
            const errorCode = resp.error.code;
            if (
              errorCode === 'messaging/invalid-registration-token' ||
              errorCode === 'messaging/registration-token-not-registered'
            ) {
              tokensToDeactivate.push(tokens[idx]);
            }
          }
        });

        if (tokensToDeactivate.length > 0) {
          await this.deviceTokenRepository.update(
            { tenant_id: tenantId, token: In(tokensToDeactivate) },
            { is_active: false },
          );
          this.logger.log(`Deactivated ${tokensToDeactivate.length} expired FCM device tokens`);
        }
      }
    } catch (error) {
      this.logger.error(`Error sending FCM push to user ${userId}:`, error);
    }
  }
}
