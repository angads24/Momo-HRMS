-- AlterTable
ALTER TABLE `leave_year_configs`
    ADD COLUMN `monthly_accrual_enabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `new_joiner_probation_months` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `new_joiner_max_per_month` DOUBLE NULL;
