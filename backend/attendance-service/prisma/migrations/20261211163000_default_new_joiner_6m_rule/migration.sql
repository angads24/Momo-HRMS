-- AlterTable: Default new joiner rule to first 6 months at max 1 day/month
ALTER TABLE `leave_year_configs`
    MODIFY COLUMN `new_joiner_probation_months` INTEGER NOT NULL DEFAULT 6,
    MODIFY COLUMN `new_joiner_max_per_month` DOUBLE NULL DEFAULT 1;

-- Backfill untouched DEFAULT organization config if admin has not explicitly saved custom rules yet
UPDATE `leave_year_configs`
SET
    `new_joiner_probation_months` = 6,
    `new_joiner_max_per_month` = COALESCE(`new_joiner_max_per_month`, 1)
WHERE `company_id` = 'DEFAULT'
  AND `new_joiner_probation_months` = 0
  AND `updated_by_user_id` IS NULL;
