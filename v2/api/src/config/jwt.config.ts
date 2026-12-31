import { registerAs } from '@nestjs/config';

export default registerAs('jwt', () => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET is required and must have at least 32 characters');
  }
  return {
    secret,
    expiresIn: process.env.JWT_EXPIRATION_TIME || '30d',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRATION_TIME || '30d',
  };
});
