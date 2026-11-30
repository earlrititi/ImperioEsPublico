import { LEGAL_DOCUMENT_VERSIONS } from "../config/legal";
import { EMAIL_MARKETING_CONSENT, EMAIL_MARKETING_COPY_VERSION } from "../config/email-marketing";
import { rpc } from "./reservations";

export type EmailPreference = { active: boolean; verified: boolean; blocked: boolean; updatedAt: string | null };
export const NOTICE_EMAIL_COPY = "Quiero recibir correos de Imperio Español sobre historia, cultura, novedades, productos y promociones en mi dirección verificada. Puedo darme de baja en cualquier momento.";
export async function getEmailPreference(userId: string): Promise<EmailPreference> {
  return rpc("get_account_email_preference", { p_user: userId });
}
export async function setEmailPreference(userId: string, accepted: boolean): Promise<EmailPreference> {
  return rpc("set_account_email_preference", { p_user: userId, p_accepted: accepted,
    p_version: LEGAL_DOCUMENT_VERSIONS.privacy, p_copy_version: EMAIL_MARKETING_COPY_VERSION, p_copy: EMAIL_MARKETING_CONSENT });
}

export async function setNoticeEmailPreference(userId: string, email: string, accepted: boolean): Promise<EmailPreference> {
  return rpc("set_notice_email_preference", {
    p_user: userId,
    p_email: email,
    p_accepted: accepted,
    p_version: LEGAL_DOCUMENT_VERSIONS.privacy,
    p_copy_version: "2026-11-28",
    p_copy: NOTICE_EMAIL_COPY,
  });
}
