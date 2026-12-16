import fs from 'node:fs';
import path from 'node:path';
import cron, { type ScheduledTask } from 'node-cron';
import nodemailer from 'nodemailer';
import type { BackupSchedule, SmtpConfig } from '../../shared/types';
import type { LedgerRepository } from '../db/ledger';
import type { BackupService } from './backup';

const SCHEDULE_TO_CRON: Record<Exclude<BackupSchedule, 'NONE'>, string> = {
  DAILY: '0 2 * * *', // 02:00 every day
  WEEKLY: '0 2 * * 0', // 02:00 every Sunday
  MONTHLY: '0 2 1 * *', // 02:00 on the 1st of each month
};

export class EmailBackupScheduler {
  private task: ScheduledTask | null = null;

  constructor(
    private readonly ledger: LedgerRepository,
    private readonly backupService: BackupService,
    private readonly decryptSmtpJson: (raw: string) => string = (s) => s
  ) {}

  reloadSchedule(): void {
    if (this.task) {
      this.task.stop();
      this.task = null;
    }

    const settings = this.ledger.getSettings();
    if (settings.backup_schedule === 'NONE') return;

    const expr = SCHEDULE_TO_CRON[settings.backup_schedule];
    if (!expr) return;

    this.task = cron.schedule(expr, () => {
      void this.sendBackupNow().catch((err) => {
        console.error('[EmailBackupScheduler] Scheduled backup failed:', err);
      });
    });
  }

  async sendBackupNow(): Promise<{ ok: boolean; message: string }> {
    const settings = this.ledger.getSettings();
    let cfg: SmtpConfig;
    try {
      const decryptedJson = this.decryptSmtpJson(settings.smtp_config_json || '{}');
      cfg = JSON.parse(decryptedJson || '{}') as SmtpConfig;
    } catch {
      throw new Error('Invalid SMTP configuration JSON.');
    }

    if (!cfg.host || !cfg.email || !cfg.appPassword || !cfg.targetEmail) {
      throw new Error('Please configure SMTP host, sender email, app password, and recipient.');
    }

    const attachmentPath = await this.backupService.createArchiveForEmail(
      Boolean(cfg.encryptZip),
      cfg.zipPassword
    );

    try {
      const transporter = nodemailer.createTransport({
        host: cfg.host,
        port: Number(cfg.port) || 587,
        secure: Boolean(cfg.secure) || Number(cfg.port) === 465,
        auth: {
          user: cfg.email,
          pass: cfg.appPassword,
        },
      });

      await transporter.sendMail({
        from: `"Jibam Accounting" <${cfg.email}>`,
        to: cfg.targetEmail,
        subject: `Jibam Encrypted Backup — ${new Date().toISOString().slice(0, 10)}`,
        text: `Attached is your automated Jibam double-entry ledger backup (${path.basename(attachmentPath)}).`,
        attachments: [
          {
            filename: path.basename(attachmentPath),
            path: attachmentPath,
          },
        ],
      });

      this.ledger.updateSettings({ last_backup_at: new Date().toISOString() });
      return { ok: true, message: `Backup emailed to ${cfg.targetEmail}` };
    } finally {
      try {
        fs.unlinkSync(attachmentPath);
      } catch {
        // ignore cleanup error
      }
    }
  }

  stop(): void {
    if (this.task) {
      this.task.stop();
      this.task = null;
    }
  }
}
