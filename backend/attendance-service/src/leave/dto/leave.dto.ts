import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  AccrualFrequencyType,
  LeaveDayType,
  LeaveEligibilityUnit,
  LeaveRoundingMode,
  PartialMonthProrationMode,
} from '@prisma/client';

export const LEAVE_TYPE_CODE_REGEX = /^[A-Za-z0-9][A-Za-z0-9_\s-]{1,63}$/;

export class ApplyLeaveDto {
  @ApiProperty({ example: 'CASUAL' })
  @IsString()
  @IsNotEmpty()
  @Matches(LEAVE_TYPE_CODE_REGEX, {
    message: 'leaveType must be 2-64 alphanumeric/underscore characters',
  })
  leaveType!: string;

  @ApiPropertyOptional({ enum: LeaveDayType, default: LeaveDayType.FULL_DAY })
  @IsOptional()
  @IsEnum(LeaveDayType)
  dayType?: LeaveDayType;

  @ApiProperty({ example: '2026-12-10' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be YYYY-MM-DD' })
  startDate!: string;

  @ApiProperty({ example: '2026-12-11' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate must be YYYY-MM-DD' })
  endDate!: string;

  @ApiProperty({ example: 'Family function out of town' })
  @IsString()
  @IsNotEmpty()
  @MinLength(5, { message: 'Please provide a reason of at least 5 characters' })
  reason!: string;

  @ApiPropertyOptional({ example: 'priya.patil@company.com' })
  @IsOptional()
  @IsString()
  targetHrEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  employeeId?: string;

  @ApiPropertyOptional({ nullable: true, example: 'https://files.company.com/doc.pdf' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  attachmentUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}

export class CancelLeaveDto {
  @ApiPropertyOptional({ example: 'Plans changed' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ example: 1, description: 'Optional partial days to cancel from endDate backwards' })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(365)
  cancelDays?: number;
}

export class ReviewDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsString()
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reviewerName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reviewerEmail?: string;
}

export class CreateLeavePolicyDto {
  @ApiPropertyOptional({ example: 'DEFAULT' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companyId?: string;

  @ApiPropertyOptional({ example: 'MATERNITY' })
  @IsOptional()
  @IsString()
  @Matches(LEAVE_TYPE_CODE_REGEX, {
    message: 'leaveType must be 2-64 alphanumeric/underscore characters',
  })
  leaveType?: string;

  @ApiProperty({ example: 'Maternity Leave' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  displayName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiPropertyOptional({ nullable: true, example: 90 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  annualQuotaDays?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  allowHalfDay?: boolean;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  minAdvanceNoticeDays?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  maxConsecutiveDays?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  excludeWeekends?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  excludeHolidays?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  compOffExpiryDays?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  allowYearEndReset?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  allowCarryForward?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  allowEncashment?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  maxCarryForwardDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  maxEncashmentDays?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  monthlyAccrualEnabled?: boolean;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  newJoinerProbationMonths?: number;

  @ApiPropertyOptional({ nullable: true, example: 1 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(31)
  newJoinerMaxPerMonth?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  newJoinerAnnualQuotaDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(31)
  newJoinerMonthlyRate?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  oldEmployeeAnnualQuotaDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(31)
  oldEmployeeMonthlyRate?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(365)
  minApplicationDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(999)
  maxAccumulationDays?: number | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  allowNegativeBalance?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  @ApiPropertyOptional({ nullable: true, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  applicableCategories?: string[] | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  requiresDocument?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  documentRequiredAfterDays?: number | null;

  @ApiPropertyOptional({ example: '2026-04-01' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveFrom must be YYYY-MM-DD' })
  effectiveFrom?: string;

  @ApiPropertyOptional({ nullable: true, example: '2027-03-31' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveTo must be YYYY-MM-DD' })
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  changeReason?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateLeavePolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  displayName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  annualQuotaDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowHalfDay?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  minAdvanceNoticeDays?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  maxConsecutiveDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  excludeWeekends?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  excludeHolidays?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  compOffExpiryDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowYearEndReset?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowCarryForward?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowEncashment?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  maxCarryForwardDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  maxEncashmentDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  monthlyAccrualEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  newJoinerProbationMonths?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(31)
  newJoinerMaxPerMonth?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  newJoinerAnnualQuotaDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(31)
  newJoinerMonthlyRate?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  oldEmployeeAnnualQuotaDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(31)
  oldEmployeeMonthlyRate?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(365)
  minApplicationDays?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(999)
  maxAccumulationDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowNegativeBalance?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  @ApiPropertyOptional({ nullable: true, type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  applicableCategories?: string[] | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresDocument?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(365)
  documentRequiredAfterDays?: number | null;

  @ApiPropertyOptional({ example: '2026-04-01' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveFrom must be YYYY-MM-DD' })
  effectiveFrom?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveTo must be YYYY-MM-DD' })
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  changeReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCompanyLeaveRulesDto {
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  monthlyAccrualEnabled?: boolean;

  @ApiPropertyOptional({ default: 6, example: 6 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1825)
  newJoinerProbationMonths?: number;

  @ApiPropertyOptional({ enum: LeaveEligibilityUnit, default: LeaveEligibilityUnit.MONTHS })
  @IsOptional()
  @IsEnum(LeaveEligibilityUnit)
  newJoinerEligibilityUnit?: LeaveEligibilityUnit;

  @ApiPropertyOptional({ nullable: true, example: 1 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(31)
  newJoinerMaxPerMonth?: number | null;

  @ApiPropertyOptional({ enum: AccrualFrequencyType, default: AccrualFrequencyType.MONTHLY })
  @IsOptional()
  @IsEnum(AccrualFrequencyType)
  newJoinerAccrualFrequency?: AccrualFrequencyType;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  newJoinerJoiningMonthEligible?: boolean;

  @ApiPropertyOptional({ enum: PartialMonthProrationMode, default: PartialMonthProrationMode.CUTOFF_DAY })
  @IsOptional()
  @IsEnum(PartialMonthProrationMode)
  newJoinerPartialMonthMode?: PartialMonthProrationMode;

  @ApiPropertyOptional({ default: 15 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  newJoinerCutoffDay?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  newJoinerCreditDay?: number;

  @ApiPropertyOptional({ enum: LeaveRoundingMode, default: LeaveRoundingMode.HALF_DAY })
  @IsOptional()
  @IsEnum(LeaveRoundingMode)
  newJoinerRoundingMode?: LeaveRoundingMode;

  @ApiPropertyOptional({ enum: AccrualFrequencyType, default: AccrualFrequencyType.YEARLY })
  @IsOptional()
  @IsEnum(AccrualFrequencyType)
  oldEmployeeCreditMethod?: AccrualFrequencyType;

  @ApiPropertyOptional({ nullable: true, example: 1.5 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(31)
  oldEmployeeMonthlyAllocation?: number | null;

  @ApiPropertyOptional({ enum: PartialMonthProrationMode, default: PartialMonthProrationMode.CUTOFF_DAY })
  @IsOptional()
  @IsEnum(PartialMonthProrationMode)
  oldEmployeeProrationMode?: PartialMonthProrationMode;

  @ApiPropertyOptional({ nullable: true, example: '2026-04-01' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'oldEmployeeEffectiveDate must be YYYY-MM-DD' })
  oldEmployeeEffectiveDate?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  compOffEnabled?: boolean;

  @ApiPropertyOptional({ default: 4 })
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(24)
  compOffMinHoursHalf?: number;

  @ApiPropertyOptional({ default: 8 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(24)
  compOffMinHoursFull?: number;

  @ApiPropertyOptional({ nullable: true, default: 90 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1095)
  compOffDefaultExpiryDays?: number | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  mixCompOffWithLeaveBalances?: boolean;
}

export class AdjustLeaveBalanceDto {
  @ApiPropertyOptional({ example: 'DEFAULT' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companyId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  employeeId!: string;

  @ApiProperty({ example: 2026 })
  @IsInt()
  @Min(2020)
  @Max(2100)
  year!: number;

  @ApiProperty({ example: 'CASUAL' })
  @IsString()
  @IsNotEmpty()
  @Matches(LEAVE_TYPE_CODE_REGEX, {
    message: 'leaveType must be 2-64 alphanumeric/underscore characters',
  })
  leaveType!: string;

  @ApiProperty({ example: 15 })
  @IsNumber()
  @Min(0)
  @Max(365)
  allocatedDays!: number;

  @ApiPropertyOptional({ example: 'Manual annual quota adjustment' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string;
}

export class CreatePublicHolidayDto {
  @ApiProperty({ example: '2026-12-25' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @ApiProperty({ example: 'Christmas Day' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  officeId?: string;
}

