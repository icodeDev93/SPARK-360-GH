// All settings come from the environment (see server/.env.example).

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required setting ${name}`);
  return value;
}

const publicUrl = required('PUBLIC_URL').replace(/\/+$/, '');

export const config = {
  port: Number(process.env.PORT ?? 3020),
  host: process.env.HOST ?? '127.0.0.1',
  publicUrl,
  // Where platform admins open the admin console (links in admin emails).
  adminUrl: (process.env.ADMIN_URL ?? publicUrl).replace(/\/+$/, ''),
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: required('JWT_SECRET'),
  accessTokenTtl: Number(process.env.ACCESS_TOKEN_TTL ?? 3600),
  refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 30),
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? publicUrl)
    .split(',').map((origin) => origin.trim()).filter(Boolean),
  autoConfirmSignups: process.env.AUTO_CONFIRM_SIGNUPS === 'true',
  emailTokenHours: Number(process.env.EMAIL_TOKEN_HOURS ?? 24),
  smtp: {
    host: process.env.SMTP_HOST ?? '',
    port: Number(process.env.SMTP_PORT ?? 465),
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    from: process.env.MAIL_FROM ?? '',
    fromName: process.env.MAIL_FROM_NAME ?? 'GeoStella',
  },
  uploadDir: required('UPLOAD_DIR').replace(/\/+$/, ''),
};
