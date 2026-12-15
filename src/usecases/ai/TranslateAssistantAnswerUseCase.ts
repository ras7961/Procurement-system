import { MAX_TRANSLATION_TEXT_LENGTH, TRANSLATION_NOTICE, type AssistantTranslation } from "@/entities/AITranslation";
import { InvalidAnalysisInputException, UnauthorizedAccessException } from "@/entities/exceptions";
import type { AITranslationInterface } from "@/interfaces/services/AITranslationInterface";
import type { AuthorizeUseCase } from "@/usecases/authorization/AuthorizeUseCase";
import { ROLE_GUIDES } from "@/usecases/assistant/roleGuides";
import { sanitizeSourceText } from "./analysisSources";
import { validateTranslation } from "./validateTranslation";

/**
 * English → Amharic translation of an assistant answer the user has just seen. The answer is not stored server-side, so the caller sends the
 * text back. It is UNTRUSTED and length-limited; the result is re-validated (a translation may not introduce a decision) and is not stored.
 * The English original stays authoritative.
 */
export class TranslateAssistantAnswerUseCase {
  constructor(private readonly authorization: AuthorizeUseCase, private readonly translation: AITranslationInterface) {}

  async execute(input: { actingUserId: string; text: unknown }): Promise<AssistantTranslation> {
    const granted = await this.authorization.execute({ userId: input?.actingUserId, permission: "tender:read" }); // held by all four roles
    if (ROLE_GUIDES[granted.user.roleName] === undefined) throw new UnauthorizedAccessException();
    if (typeof input.text !== "string") throw new InvalidAnalysisInputException("text is required");
    const text = sanitizeSourceText(input.text).trim();
    if (text === "" || text.length > MAX_TRANSLATION_TEXT_LENGTH) throw new InvalidAnalysisInputException(`text must be 1 to ${MAX_TRANSLATION_TEXT_LENGTH} characters`);

    const [amharic] = validateTranslation([text], await this.translation.translateToAmharic({ texts: [text], kind: "assistant" }));
    return { amharic: amharic!, notice: TRANSLATION_NOTICE };
  }
}
