export const DEV_FALLBACK_SECRET = "dev-secret-change-in-production-32-chars-min";

/**
 * Возвращает секрет для подписи JWT.
 * В production секрет обязателен и не может совпадать с dev-значением;
 * вне production при пустом AUTH_SECRET используется dev-значение.
 */
export function resolveJwtSecret(
  secret: string | undefined = process.env.AUTH_SECRET,
  nodeEnv: string | undefined = process.env.NODE_ENV
): string {
  const isProduction = nodeEnv === "production";
  if (secret && !(isProduction && secret === DEV_FALLBACK_SECRET)) {
    return secret;
  }
  if (isProduction) {
    throw new Error(
      "AUTH_SECRET не задан или совпадает с dev-значением. Сгенерируйте секрет: openssl rand -base64 32"
    );
  }
  return DEV_FALLBACK_SECRET;
}
