import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import {
  generateProAnalysis,
  getGeminiHttpError,
  synthesizeRussianSpeech,
} from "@/lib/gemini";
import { canAccessProFeature } from "@/lib/usage";
import { prisma } from "@/lib/prisma";
import { uploadListeningAudio, uploadSpeechAudio } from "@/lib/storage";

const proSchema = z.object({
  type: z.enum(["pronunciation", "speaking", "listening", "errors"]),
  textInput: z.string().max(5000, "Текст слишком длинный").optional(),
  // ~10 МБ base64 (около 7 МБ аудио)
  audioBase64: z.string().max(10_000_000, "Аудио слишком большое").optional(),
  audioMimeType: z.string().max(100).optional(),
  voiceName: z.enum(["Aoede", "Kore", "Puck", "Charon"]).optional(),
});

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Необходима авторизация" }, { status: 401 });
    }

    if (!canAccessProFeature(user.plan)) {
      return NextResponse.json(
        {
          error:
            "Проверка произношения, Speaking, Listening и разбор ошибок доступны только на тарифе Pro.",
          upgradeRequired: true,
        },
        { status: 403 }
      );
    }

    const body = await request.json();
    const parsed = proSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Некорректные данные" },
        { status: 400 }
      );
    }

    const result = await generateProAnalysis({
      level: user.level,
      type: parsed.data.type,
      textInput: parsed.data.textInput,
      audioBase64: parsed.data.audioBase64,
      audioMimeType: parsed.data.audioMimeType,
    });

    let audioUrl: string | null = null;
    if (parsed.data.audioBase64 && parsed.data.audioMimeType) {
      const uploaded = await uploadSpeechAudio({
        userId: user.id,
        audioBase64: parsed.data.audioBase64,
        mimeType: parsed.data.audioMimeType,
      });
      if (uploaded) {
        audioUrl = uploaded.signedUrl;
        await prisma.speechRecording.create({
          data: {
            userId: user.id,
            objectKey: uploaded.objectKey,
            mimeType: parsed.data.audioMimeType,
            score: result.score ?? null,
            summary: result.summary,
          },
        });
      }
    }

    let listeningAudioUrl: string | null = null;
    if (parsed.data.type === "listening" && result.listeningScript) {
      const tts = await synthesizeRussianSpeech(
        result.listeningScript,
        parsed.data.voiceName ?? "Aoede"
      );
      if (tts) {
        const uploaded = await uploadListeningAudio({
          userId: user.id,
          audioBuffer: tts.audioBuffer,
          mimeType: tts.mimeType,
        });
        if (uploaded) {
          listeningAudioUrl = uploaded.signedUrl;
        }
      }
    }

    return NextResponse.json({ ...result, audioUrl, listeningAudioUrl });
  } catch (err) {
    console.error("Pro analysis error:", err);
    const { status, message } = getGeminiHttpError(err);
    return NextResponse.json({ error: message }, { status });
  }
}
