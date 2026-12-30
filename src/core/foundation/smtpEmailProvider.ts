// Standard SMTP EmailProvider powered by nodemailer.
// Strictly omits IPR draft content; fails transparently when SMTP is unconfigured or delivery fails.
import nodemailer, { type Transporter } from 'nodemailer';
import { AppError } from '../errors';
import { EmailMessage, EmailProvider } from '../repositories/interfaces';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

export function loadSmtpConfigFromEnv(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const user = process.env.SMTP_USER?.trim() || undefined;
  const pass = process.env.SMTP_PASS || undefined;
  const from = process.env.SMTP_FROM?.trim() || 'IIC Launchpad <noreply@localhost>';
  return { host, port, secure, user, pass, from };
}

export class SmtpEmailProvider implements EmailProvider {
  private readonly transporter: Transporter;
  private readonly sent: EmailMessage[] = [];

  constructor(private readonly config: SmtpConfig) {
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user && config.pass ? { user: config.user, pass: config.pass } : undefined,
    });
  }

  async send(message: Omit<EmailMessage, 'id' | 'queuedAt'>): Promise<EmailMessage> {
    if (!this.config.host) {
      throw new AppError('INTERNAL_ERROR', 'SMTP_HOST is not configured on the server.');
    }
    const info = await this.transporter.sendMail({
      from: this.config.from,
      to: message.to,
      subject: message.subject,
      text: message.bodyText,
    });
    const entry: EmailMessage = {
      ...message,
      id: info.messageId || `smtp_${Date.now()}`,
      queuedAt: new Date().toISOString(),
    };
    this.sent.push(entry);
    if (this.sent.length > 200) this.sent.shift();
    return entry;
  }

  listSent(): EmailMessage[] {
    return [...this.sent];
  }

  async verifyConnection(): Promise<boolean> {
    await this.transporter.verify();
    return true;
  }
}
