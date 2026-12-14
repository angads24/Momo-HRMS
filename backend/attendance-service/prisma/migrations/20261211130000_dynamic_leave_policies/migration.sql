-- AlterTable
ALTER TABLE `leave_policies`
    MODIFY COLUMN `leave_type` VARCHAR(64) NOT NULL,
    ADD COLUMN `is_system` BOOLEAN NOT NULL DEFAULT false;

-- Mark built-in special leave types (Comp-Off wallet & Unpaid LOP) as system policies
UPDATE `leave_policies`
SET `is_system` = true
WHERE `leave_type` IN ('COMP_OFF', 'UNPAID');

-- AlterTable
ALTER TABLE `leave_balances`
    MODIFY COLUMN `leave_type` VARCHAR(64) NOT NULL;

-- AlterTable
ALTER TABLE `leave_requests`
    MODIFY COLUMN `leave_type` VARCHAR(64) NOT NULL;

-- AlterTable
ALTER TABLE `leave_year_end_transactions`
    MODIFY COLUMN `leave_type` VARCHAR(64) NOT NULL;
