-- Complete Dynamic DOJ-Based Company-Wise Leave System Migration
-- Note: Already applied in target database; provides clean DDL parity for fresh environments.

ALTER TABLE `leave_policies`
    ADD COLUMN `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    ADD COLUMN `new_joiner_annual_quota_days` DOUBLE NULL,
    ADD COLUMN `new_joiner_monthly_rate` DOUBLE NULL,
    ADD COLUMN `old_employee_annual_quota_days` DOUBLE NULL,
    ADD COLUMN `old_employee_monthly_rate` DOUBLE NULL,
    ADD COLUMN `min_application_days` DOUBLE NULL,
    ADD COLUMN `max_accumulation_days` DOUBLE NULL,
    ADD COLUMN `allow_negative_balance` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `is_paid` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `applicable_categories` JSON NULL,
    ADD COLUMN `requires_document` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `document_required_after_days` DOUBLE NULL,
    ADD COLUMN `effective_from` DATE NOT NULL DEFAULT (curdate()),
    ADD COLUMN `effective_to` DATE NULL,
    ADD COLUMN `current_version` INTEGER NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX `leave_policies_company_id_leave_type_key` ON `leave_policies`(`company_id`, `leave_type`);
CREATE INDEX `leave_policies_company_id_idx` ON `leave_policies`(`company_id`);

ALTER TABLE `leave_balances`
    ADD COLUMN `leave_year_key` VARCHAR(64) NULL,
    ADD COLUMN `opening_balance` DECIMAL(8, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `credited_days` DECIMAL(8, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `reversed_days` DECIMAL(8, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `adjustment_days` DECIMAL(8, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `expired_days` DECIMAL(8, 2) NOT NULL DEFAULT 0.00;

CREATE UNIQUE INDEX `leave_balances_company_id_employee_id_year_leave_type_key` ON `leave_balances`(`company_id`, `employee_id`, `year`, `leave_type`);
CREATE INDEX `leave_balances_company_id_employee_id_leave_year_key_idx` ON `leave_balances`(`company_id`, `employee_id`, `leave_year_key`);

ALTER TABLE `leave_requests`
    ADD COLUMN `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    ADD COLUMN `leave_year_key` VARCHAR(64) NULL,
    ADD COLUMN `attachment_url` VARCHAR(500) NULL,
    ADD COLUMN `policy_version_used` INTEGER NULL,
    ADD COLUMN `cancellation_requested_at` DATETIME(3) NULL,
    ADD COLUMN `cancellation_reason` VARCHAR(500) NULL;

CREATE INDEX `leave_requests_company_id_employee_id_status_idx` ON `leave_requests`(`company_id`, `employee_id`, `status`);

ALTER TABLE `comp_off_grant_requests`
    ADD COLUMN `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT';
CREATE INDEX `comp_off_grant_requests_company_id_employee_id_idx` ON `comp_off_grant_requests`(`company_id`, `employee_id`);

ALTER TABLE `comp_off_credits`
    ADD COLUMN `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    ADD COLUMN `used_days` DECIMAL(8, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `expired_days` DECIMAL(8, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `is_expired` BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX `comp_off_credits_company_id_employee_id_idx` ON `comp_off_credits`(`company_id`, `employee_id`);

ALTER TABLE `public_holidays`
    ADD COLUMN `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT';
CREATE UNIQUE INDEX `public_holidays_company_id_date_key` ON `public_holidays`(`company_id`, `date`);
CREATE INDEX `public_holidays_company_id_idx` ON `public_holidays`(`company_id`);

ALTER TABLE `leave_year_configs`
    ADD COLUMN `new_joiner_eligibility_unit` ENUM('MONTHS', 'DAYS') NOT NULL DEFAULT 'MONTHS',
    ADD COLUMN `new_joiner_accrual_frequency` ENUM('MONTHLY', 'YEARLY') NOT NULL DEFAULT 'MONTHLY',
    ADD COLUMN `new_joiner_joining_month_eligible` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `new_joiner_partial_month_mode` ENUM('NONE', 'PRO_RATA_DAYS', 'CUTOFF_DAY') NOT NULL DEFAULT 'CUTOFF_DAY',
    ADD COLUMN `new_joiner_cutoff_day` INTEGER NOT NULL DEFAULT 15,
    ADD COLUMN `new_joiner_credit_day` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `new_joiner_rounding_mode` ENUM('HALF_DAY', 'EXACT_2DEC', 'CEIL_HALF', 'FLOOR_HALF') NOT NULL DEFAULT 'HALF_DAY',
    ADD COLUMN `old_employee_credit_method` ENUM('MONTHLY', 'YEARLY') NOT NULL DEFAULT 'YEARLY',
    ADD COLUMN `old_employee_monthly_allocation` DOUBLE NULL,
    ADD COLUMN `old_employee_proration_mode` ENUM('NONE', 'PRO_RATA_DAYS', 'CUTOFF_DAY') NOT NULL DEFAULT 'CUTOFF_DAY',
    ADD COLUMN `old_employee_effective_date` DATE NULL,
    ADD COLUMN `comp_off_enabled` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `comp_off_min_hours_half` DOUBLE NOT NULL DEFAULT 4,
    ADD COLUMN `comp_off_min_hours_full` DOUBLE NOT NULL DEFAULT 8,
    ADD COLUMN `comp_off_default_expiry_days` INTEGER NULL DEFAULT 90,
    ADD COLUMN `mix_comp_off_with_leave_balances` BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE `leave_policy_versions` (
    `id` VARCHAR(191) NOT NULL,
    `policy_id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    `leave_type` VARCHAR(64) NOT NULL,
    `version_number` INTEGER NOT NULL,
    `effective_from` DATE NOT NULL,
    `effective_to` DATE NULL,
    `snapshot` JSON NOT NULL,
    `changed_by_user_id` VARCHAR(64) NULL,
    `changed_by_name` VARCHAR(128) NULL,
    `change_reason` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `leave_policy_versions_policy_id_version_number_key`(`policy_id`, `version_number`),
    INDEX `leave_policy_versions_company_id_leave_type_effective_from_idx`(`company_id`, `leave_type`, `effective_from`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `leave_policy_audit_logs` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    `leave_type` VARCHAR(64) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `version_number` INTEGER NULL,
    `previous_value` JSON NULL,
    `new_value` JSON NOT NULL,
    `changed_by_user_id` VARCHAR(64) NULL,
    `changed_by_name` VARCHAR(128) NULL,
    `reason` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `leave_policy_audit_logs_company_id_created_at_idx`(`company_id`, `created_at`),
    INDEX `leave_policy_audit_logs_company_id_leave_type_idx`(`company_id`, `leave_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `leave_ledger_transactions` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    `employee_id` VARCHAR(64) NOT NULL,
    `leave_type` VARCHAR(64) NOT NULL,
    `leave_year_key` VARCHAR(64) NOT NULL,
    `leave_year` INTEGER NOT NULL,
    `period_month` VARCHAR(7) NULL,
    `transaction_type` ENUM('OPENING', 'MONTHLY_CREDIT', 'YEARLY_CREDIT', 'LEAVE_APPLICATION', 'APPROVED', 'REJECTED', 'CANCELLED', 'REVERSAL', 'ADMIN_ADJUSTMENT', 'EXPIRED', 'CARRY_FORWARD', 'ENCASHMENT') NOT NULL,
    `days` DECIMAL(8, 2) NOT NULL,
    `balance_after` DECIMAL(8, 2) NULL,
    `policy_version_id` VARCHAR(64) NULL,
    `policy_version_number` INTEGER NULL,
    `classification_at_event` VARCHAR(32) NULL,
    `idempotency_key` VARCHAR(160) NULL,
    `reference_id` VARCHAR(64) NULL,
    `description` VARCHAR(500) NULL,
    `metadata` JSON NULL,
    `created_by_user_id` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `leave_ledger_transactions_idempotency_key_key`(`idempotency_key`),
    INDEX `ltx_comp_emp_fy_created_idx`(`company_id`, `employee_id`, `leave_year_key`, `created_at`),
    INDEX `ltx_comp_type_tx_idx`(`company_id`, `leave_type`, `transaction_type`),
    INDEX `leave_ledger_transactions_employee_id_created_at_idx`(`employee_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `monthly_accrual_job_runs` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    `leave_year_key` VARCHAR(64) NOT NULL,
    `leave_year` INTEGER NOT NULL,
    `period_month` VARCHAR(7) NOT NULL,
    `status` ENUM('IN_PROGRESS', 'COMPLETED', 'PARTIAL', 'FAILED') NOT NULL DEFAULT 'IN_PROGRESS',
    `triggered_by` VARCHAR(32) NOT NULL DEFAULT 'CRON',
    `total_employees` INTEGER NOT NULL DEFAULT 0,
    `credited_count` INTEGER NOT NULL DEFAULT 0,
    `skipped_count` INTEGER NOT NULL DEFAULT 0,
    `failed_count` INTEGER NOT NULL DEFAULT 0,
    `error_summary` TEXT NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `m_accrual_comp_yr_mo_key`(`company_id`, `leave_year_key`, `period_month`),
    INDEX `monthly_accrual_job_runs_company_id_status_idx`(`company_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
