import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { generateTutorReply, getGeminiHttpError } from "@/lib/gemini";
import { getUserUsageStatus, releaseUsage, reserveUsage } from "@/lib/usage";

// Фиксированная стоимость одного обращения к репетитору (секунды практики).
const CHAT_USAGE_SECONDS = 15;

const chatSchema = z.object({
  mode: z.enum(["chat", "grammar", "quiz", "listening"]),
  prompt: z.string().min(1, "Введите сообщение").max(2000, "Сообщение слишком длинное"),
  lessonTitle: z.string().max(200, "Название урока слишком длинное").optional(),
  tzOffset: z.number().optional(),
});

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Необходима авторизация" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = chatSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Некорректный запрос" },
        { status: 400 }
      );
    }

    const tzOffset = parsed.data.tzOffset ?? 0;

    // Резервируем время атомарно ДО вызова Gemini: параллельные запросы
    // не смогут одновременно пройти проверку лимита.
    const reservation = await reserveUsage(user.id, user.plan, CHAT_USAGE_SECONDS, tzOffset);
    if (!reservation.reserved) {
      return NextResponse.json(
        {
          error:
            "Дневной лимит 10 минут на тарифе Free исчерпан. Он обновится в полночь, или перейдите на Pro для безлимита.",
          usage: reservation.status,
        },
        { status: 403 }
      );
    }

    let reply;
    try {
      reply = await generateTutorReply({
        level: user.level,
        mode: parsed.data.mode,
        prompt: parsed.data.prompt,
        lessonTitle: parsed.data.lessonTitle,
      });
    } catch (err) {
      // Запрос не удался: возвращаем зарезервированные секунды.
      await releaseUsage(user.id, user.plan, CHAT_USAGE_SECONDS, reservation.dateKey).catch(
        (releaseErr) => console.error("Usage release error:", releaseErr)
      );
      throw err;
    }

    const usage = await getUserUsageStatus(user.id, user.plan, tzOffset);

    return NextResponse.json({
      reply: reply.text,
      isDemo: reply.isDemo,
      usage,
    });
  } catch (err) {
    console.error("Tutor chat error:", err);
    const { status, message } = getGeminiHttpError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
