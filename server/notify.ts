/**
 * Sends sign-up codes by email or SMS.
 *
 * Which service is used depends on the settings (environment variables) on the
 * host. When none are set, the code is written to the server log instead, so
 * the sign-up flow can be tried without any accounts.
 *
 * Email (first one that is set up wins):
 *   1. RESEND_API_KEY + EMAIL_FROM            -> Resend (https://resend.com), needs your own domain
 *   2. BREVO_API_KEY + EMAIL_FROM             -> Brevo (https://www.brevo.com), free 300 emails a day;
 *      EMAIL_FROM must be a sender you verified in Brevo
 *   3. SMTP_HOST + SMTP_USER + SMTP_PASS      -> any SMTP server, e.g. Gmail
 *      (Render's free plan blocks SMTP, so this only works on other hosts)
 *   4. MASTERAPI_URL + MASTERAPI_KEY          -> MasterAPI one-time codes, when
 *      email is set up there (it sends and checks the code itself)
 *
 * SMS (first one that is set up wins):
 *   1. SMSPORTAL_CLIENT_ID + SMSPORTAL_SECRET -> SMSPortal (South Africa)
 *   2. TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN
 *      + TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID -> Twilio
 */

import { masterApi, masterApiConfig, MasterApiError } from "./masterapi";

const env = (name: string) => (process.env[name] || "").trim();
const APP_NAME = () => env("APP_NAME") || "Chat";

export type Channel = "email" | "sms";

export type CodePurpose = "signup" | "reset";

const emailJsReady = () => !!(env("EMAILJS_TEMPLATE_ID") && env("EMAILJS_PUBLIC_KEY"));

export function emailProvider(): "emailjs" | "resend" | "brevo" | "smtp" | "masterapi" | null {
  // EmailJS comes first: it sends from your own Gmail (connected in EmailJS) over HTTPS.
  if (emailJsReady()) return "emailjs";
  // Resend comes first when its key is set on this server. Without EMAIL_FROM it uses
  // Resend's test sender (onboarding@resend.dev), which only reaches the Resend account's own email.
  if (env("RESEND_API_KEY")) return "resend";
  if (masterApiConfig() && env("MASTERAPI_EMAIL_CODES") !== "false") return "masterapi";
  if (env("BREVO_API_KEY") && env("EMAIL_FROM")) return "brevo";
  if (env("SMTP_HOST") && env("SMTP_USER") && env("SMTP_PASS")) return "smtp";
  return null;
}

/**
 * Asks MasterAPI to email a code. Returns false when MasterAPI has no email
 * set up (the caller then falls back to test mode).
 */
export async function sendMasterApiCode(to: string): Promise<boolean> {
  try {
    await masterApi("POST", "/otp/send", { body: { to, purpose: "chat-signup" } });
    return true;
  } catch (err) {
    if (err instanceof MasterApiError && err.status === 503) {
      console.log(`[signup] MasterAPI has no email set up yet (${err.message}). Using test mode.`);
      return false;
    }
    throw err;
  }
}

export async function checkMasterApiCode(to: string, code: string): Promise<{ valid: boolean; reason?: string }> {
  return masterApi("POST", "/otp/verify", { body: { to, code, purpose: "chat-signup" } });
}

export function smsProvider(): "smsportal" | "twilio" | null {
  if (env("SMSPORTAL_CLIENT_ID") && env("SMSPORTAL_SECRET")) return "smsportal";
  if (env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && (env("TWILIO_FROM") || env("TWILIO_MESSAGING_SERVICE_SID")))
    return "twilio";
  return null;
}

export function providerFor(channel: Channel) {
  return channel === "email" ? emailProvider() : smsProvider();
}

export function describeProviders() {
  return { email: emailProvider() || "log only", sms: smsProvider() || "log only" };
}

function codeText(code: string) {
  return `${code} is your ${APP_NAME()} code. It expires in 10 minutes. Don't share it with anyone.`;
}

async function check(res: Response, service: string) {
  if (res.ok) return res;
  const body = await res.text().catch(() => "");
  throw new Error(`${service} answered ${res.status}: ${body.slice(0, 300)}`);
}

// ---------------- Email ----------------

/** The email service is set up but can't reach this person yet (e.g. Resend without a verified domain). */
class EmailNotReadyError extends Error {}

async function sendEmail(to: string, code: string, purpose: CodePurpose) {
  const subject = `${code} is your ${APP_NAME()} code`;
  const text = codeText(code);
  const why = purpose === "reset" ? "reset your password on" : "finish signing up to";
  const html = `<div style="font-family:system-ui,sans-serif;max-width:420px;margin:auto;padding:24px">
  <p style="color:#555">Use this code to ${why} ${APP_NAME()}:</p>
  <p style="font-size:32px;letter-spacing:8px;font-weight:700;color:#4f46e5;margin:16px 0">${code}</p>
  <p style="color:#888;font-size:13px">It expires in 10 minutes. If you didn't ask for it, you can ignore this email.</p>
</div>`;

  const provider = emailProvider();
  if (provider === "emailjs") {
    // https://www.emailjs.com/docs/rest-api/send/ (server calls need "Allow EmailJS API for
    // non-browser applications" switched on in EmailJS: Account > Security).
    const res = await fetch(env("EMAILJS_API_URL") || "https://api.emailjs.com/api/v1.0/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service_id: env("EMAILJS_SERVICE_ID") || "default_service",
        template_id: env("EMAILJS_TEMPLATE_ID"),
        user_id: env("EMAILJS_PUBLIC_KEY"),
        ...(env("EMAILJS_PRIVATE_KEY") ? { accessToken: env("EMAILJS_PRIVATE_KEY") } : {}),
        template_params: {
          to_email: to,
          email: to,
          code,
          passcode: code,
          app_name: APP_NAME(),
          action: purpose === "reset" ? "reset your password" : "finish signing up",
          minutes: "10",
        },
      }),
    });
    if (res.ok) return;
    const body = (await res.text().catch(() => "")).slice(0, 300);
    // 4xx means EmailJS isn't set up right yet (template, keys, non-browser calls switched off).
    if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new EmailNotReadyError(`EmailJS answered ${res.status}: ${body}`);
    throw new Error(`EmailJS answered ${res.status}: ${body}`);
  }
  if (provider === "masterapi") throw new Error("MasterAPI codes are sent with sendMasterApiCode");
  if (provider === "resend") {
    await check(
      await fetch(env("RESEND_API_URL") || "https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: env("EMAIL_FROM") || `${APP_NAME()} <onboarding@resend.dev>`, to: [to], subject, text, html }),
      }),
      "Resend",
    ).catch((err: Error) => {
      // Until a domain is verified, Resend only delivers to the account owner's own email.
      if (/verify a domain|domain is not verified|testing emails/i.test(err.message)) throw new EmailNotReadyError(err.message);
      throw err;
    });
    return;
  }
  if (provider === "brevo") {
    // EMAIL_FROM can be "Name <email@x.com>" or just the address.
    const from = env("EMAIL_FROM");
    const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
    const sender = m ? { name: m[1].replace(/^"|"$/g, "") || APP_NAME(), email: m[2] } : { name: APP_NAME(), email: from };
    await check(
      await fetch(env("BREVO_API_URL") || "https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": env("BREVO_API_KEY"), "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ sender, to: [{ email: to }], subject, htmlContent: html }),
      }),
      "Brevo",
    );
    return;
  }
  if (provider === "smtp") {
    const nodemailer = await import("nodemailer");
    const port = Number(env("SMTP_PORT")) || 465;
    const transport = nodemailer.createTransport({
      host: env("SMTP_HOST"),
      port,
      secure: port === 465,
      auth: { user: env("SMTP_USER"), pass: env("SMTP_PASS") },
    });
    await transport.sendMail({ from: env("EMAIL_FROM") || `${APP_NAME()} <${env("SMTP_USER")}>`, to, subject, text, html });
    return;
  }
  throw new Error("No email service set up");
}

// ---------------- SMS ----------------

let smsPortalToken: { value: string; expires: number } | null = null;

async function smsPortalAuth() {
  if (smsPortalToken && smsPortalToken.expires > Date.now()) return smsPortalToken.value;
  const basic = Buffer.from(`${env("SMSPORTAL_CLIENT_ID")}:${env("SMSPORTAL_SECRET")}`).toString("base64");
  const res = await check(
    await fetch("https://rest.smsportal.com/v1/Authentication", { headers: { Authorization: `Basic ${basic}` } }),
    "SMSPortal",
  );
  const data = (await res.json()) as { token: string };
  // Tokens last 24 hours; refresh a bit earlier.
  smsPortalToken = { value: data.token, expires: Date.now() + 20 * 3_600_000 };
  return data.token;
}

async function sendSms(to: string, code: string) {
  const text = codeText(code);
  const provider = smsProvider();
  if (provider === "smsportal") {
    const token = await smsPortalAuth();
    await check(
      await fetch("https://rest.smsportal.com/v1/bulkmessages", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        // SMSPortal takes the number without the leading "+".
        body: JSON.stringify({ messages: [{ content: text, destination: to.replace(/^\+/, "") }] }),
      }),
      "SMSPortal",
    );
    return;
  }
  if (provider === "twilio") {
    const sid = env("TWILIO_ACCOUNT_SID");
    const form = new URLSearchParams({ To: to, Body: text });
    if (env("TWILIO_MESSAGING_SERVICE_SID")) form.set("MessagingServiceSid", env("TWILIO_MESSAGING_SERVICE_SID"));
    else form.set("From", env("TWILIO_FROM"));
    await check(
      await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${env("TWILIO_AUTH_TOKEN")}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
      }),
      "Twilio",
    );
    return;
  }
  throw new Error("No SMS service set up");
}

/**
 * Sends the code. Returns "sent" when a real email/SMS went out, or "logged"
 * when no service is set up and the code was only written to the server log.
 */
/**
 * Sends a code. "logged" = no service is set up (test mode). "not-ready" = a service is
 * set up but couldn't reach this person yet (e.g. EmailJS template or Resend domain not set).
 */
export async function sendCode(channel: Channel, to: string, code: string, purpose: CodePurpose = "signup"): Promise<"sent" | "logged" | "not-ready"> {
  if (!providerFor(channel)) {
    console.log(`[signup] No ${channel === "email" ? "email" : "SMS"} service set up. Code for ${to}: ${code}`);
    return "logged";
  }
  if (channel === "sms") {
    await sendSms(to, code);
    return "sent";
  }
  try {
    await sendEmail(to, code, purpose);
    return "sent";
  } catch (err) {
    if (!(err instanceof EmailNotReadyError)) throw err;
    console.log(`[signup] The email service can't send yet: ${err.message}`);
    return "not-ready";
  }
}
