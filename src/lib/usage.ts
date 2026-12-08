import { prisma } from "@/lib/prisma";

export const FREE_DAILY_LIMIT_SECONDS = 10 * 60; // 10 минут практики в день
export const FREE_LESSON_LIMIT = 5; // 5 бесплатных уроков

export type PlanType = "FREE" | "PRO";

/**
 * Возвращает ключ текущих суток (YYYY-MM-DD) с учетом смещения часового пояса клиента.
 * Сброс происходит ровно в 00:00 (полночь) по местному времени пользователя.
 */
export function getDateKeyForNow(now = new Date(), tzOffsetMinutes = 0): string {
  const shifted = new Date(now.getTime() - tzOffsetMinutes * 60_000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Сколько секунд осталось до ближайшей полуночи (00:00).
 */
export function getSecondsUntilMidnight(now = new Date(), tzOffsetMinutes = 0): number {
  const shifted = new Date(now.getTime() - tzOffsetMinutes * 60_000);
  const nextMidnight = new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate() + 1,
      0,
      0,
      0,
      0
    )
  );
  return Math.max(1, Math.ceil((nextMidnight.getTime() - shifted.getTime()) / 1000));
}

export function calculateRemainingSeconds(plan: string, secondsUsed: number): number | null {
  if (plan === "PRO") return null; // Неограниченное время
  return Math.max(0, FREE_DAILY_LIMIT_SECONDS - secondsUsed);
}

export function canAccessLesson(plan: string, isFreeLesson: boolean): boolean {
  if (plan === "PRO") return true;
  return isFreeLesson;
}

export function canAccessProFeature(plan: string): boolean {
  return plan === "PRO";
}

export async function getUserUsageStatus(
  userId: string,
  plan: string,
  tzOffsetMinutes = 0
) {
  const dateKey = getDateKeyForNow(new Date(), tzOffsetMinutes);
  const secondsUntilReset = getSecondsUntilMidnight(new Date(), tzOffsetMinutes);

  if (plan === "PRO") {
    return {
      plan: "PRO" as PlanType,
      dateKey,
      secondsUsed: 0,
      dailyLimitSeconds: null,
      remainingSeconds: null,
      isLimitReached: false,
      secondsUntilReset,
    };
  }

  const record = await prisma.dailyUsage.findUnique({
    where: { userId_dateKey: { userId, dateKey } },
  });

  const secondsUsed = record?.secondsUsed ?? 0;
  const remainingSeconds = Math.max(0, FREE_DAILY_LIMIT_SECONDS - secondsUsed);

  return {
    plan: "FREE" as PlanType,
    dateKey,
    secondsUsed,
    dailyLimitSeconds: FREE_DAILY_LIMIT_SECONDS,
    remainingSeconds,
    isLimitReached: remainingSeconds <= 0,
    secondsUntilReset,
  };
}

function clampIncrement(seconds: number): number {
  return Math.max(0, Math.min(120, Math.round(seconds)));
}

/** Гарантирует наличие строки учёта за сутки (безопасно при параллельных вызовах). */
async function ensureUsageRow(userId: string, dateKey: string) {
  // INSERT ... ON CONFLICT DO NOTHING: без ошибок, если параллельный запрос создал строку первым.
  await prisma.dailyUsage.createMany({
    data: [{ userId, dateKey, secondsUsed: 0 }],
    skipDuplicates: true,
  });
}

/**
 * Атомарно добавляет секунды, пока лимит не исчерпан. Проверка «лимит не достигнут»
 * и прибавление выполняются одним UPDATE, поэтому параллельные запросы не могут
 * пройти проверку одновременно. Последний неполный интервал разрешён, итог не выше лимита.
 * Возвращает true, если секунды списаны.
 */
async function addUsageAtomic(userId: string, dateKey: string, seconds: number) {
  await ensureUsageRow(userId, dateKey);

  const { count } = await prisma.dailyUsage.updateMany({
    where: { userId, dateKey, secondsUsed: { lt: FREE_DAILY_LIMIT_SECONDS } },
    data: { secondsUsed: { increment: seconds } },
  });

  if (count > 0) {
    await prisma.dailyUsage.updateMany({
      where: { userId, dateKey, secondsUsed: { gt: FREE_DAILY_LIMIT_SECONDS } },
      data: { secondsUsed: FREE_DAILY_LIMIT_SECONDS },
    });
  }

  return count > 0;
}

/**
 * Резервирует секунды практики ДО дорогой операции (вызова Gemini).
 * Если лимит исчерпан, reserved = false и ничего не списывается.
 * Для возврата при ошибке используйте releaseUsage с тем же dateKey.
 */
export async function reserveUsage(
  userId: string,
  plan: string,
  seconds: number,
  tzOffsetMinutes = 0
) {
  const dateKey = getDateKeyForNow(new Date(), tzOffsetMinutes);

  if (plan === "PRO") {
    return {
      reserved: true,
      dateKey,
      status: await getUserUsageStatus(userId, plan, tzOffsetMinutes),
    };
  }

  const reserved = await addUsageAtomic(userId, dateKey, clampIncrement(seconds));
  return {
    reserved,
    dateKey,
    status: await getUserUsageStatus(userId, plan, tzOffsetMinutes),
  };
}

/** Возвращает ранее зарезервированные секунды (например, если запрос к Gemini упал). */
export async function releaseUsage(
  userId: string,
  plan: string,
  seconds: number,
  dateKey: string
) {
  if (plan === "PRO") return;
  const n = clampIncrement(seconds);
  if (n === 0) return;
  await prisma.dailyUsage.updateMany({
    where: { userId, dateKey, secondsUsed: { gte: n } },
    data: { secondsUsed: { decrement: n } },
  });
}

export async function incrementUserUsage(
  userId: string,
  plan: string,
  addSeconds: number,
  tzOffsetMinutes = 0
) {
  if (plan === "PRO") {
    return getUserUsageStatus(userId, plan, tzOffsetMinutes);
  }

  const dateKey = getDateKeyForNow(new Date(), tzOffsetMinutes);
  await addUsageAtomic(userId, dateKey, clampIncrement(addSeconds));

  return getUserUsageStatus(userId, plan, tzOffsetMinutes);
}
