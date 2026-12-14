-- AlterTable
ALTER TABLE `employees`
    ADD COLUMN `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT';

-- CreateIndex
CREATE INDEX `employees_company_id_idx` ON `employees`(`company_id`);
