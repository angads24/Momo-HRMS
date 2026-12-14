import { Injectable, Logger } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { LeaveMonthlyAccrualService } from '../services/leave-monthly-accrual.service';

/**
 * Daily scheduler (default 00:20 UTC) evaluating every company's active employees,
 * DOJ eligibility transitions, and monthly/yearly leave credits + Comp-Off expiration.
 * Uses idempotent ledger keys so re-runs and retries never double-credit.
 */
@Injectable()
export class LeaveMonthlyAccrualScheduler {
  private readonly logger = new Logger(LeaveMonthlyAccrualScheduler.name);

  constructor(
    private readonly accrualService: LeaveMonthlyAccrualService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {
    const cron = process.env.LEAVE_MONTHLY_ACCRUAL_CRON || '0 20 0 * * *';
    const job = new CronJob(cron, () => {
      this.runDailyAccrualCheck(new Date()).catch((err) => {
        this.logger.error(`Daily accrual check crashed: ${(err as Error).message}`);
      });
    });
    this.schedulerRegistry.addCronJob('leave-monthly-accrual', job as any);
    job.start();
    this.logger.log(`Leave monthly accrual scheduler started (cron="${cron}")`);
  }

  async runDailyAccrualCheck(now: Date = new Date()) {
    return this.accrualService.runAllCompaniesAccrual(now);
  }
}
