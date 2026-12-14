import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ApprovalStatus, LeaveDayType } from '@prisma/client';
import { ApiMessage } from '../../common/decorators/api-message.decorator';
import { CurrentEmployee } from '../../common/decorators/current-employee.decorator';
import { ErrorCodes } from '../../common/constants/error-codes';
import { AppException } from '../../common/exceptions/app.exception';
import { EmployeeAuthContext } from '../../common/interfaces/employee-auth-context.interface';
import {
  AdjustLeaveBalanceDto,
  ApplyLeaveDto,
  CancelLeaveDto,
  CreateLeavePolicyDto,
  CreatePublicHolidayDto,
  ReviewDecisionDto,
  UpdateCompanyLeaveRulesDto,
  UpdateLeavePolicyDto,
} from '../dto/leave.dto';
import { LeaveMonthlyAccrualService } from '../services/leave-monthly-accrual.service';
import { LeavePolicyService, SYSTEM_LEAVE_TYPES } from '../services/leave-policy.service';
import { LeaveService } from '../services/leave.service';
import { LeaveSettlementService } from '../services/leave-settlement.service';

@ApiTags('leaves')
@Controller('leaves')
export class LeaveController {
  constructor(
    private readonly leaveService: LeaveService,
    private readonly policyService: LeavePolicyService,
    @Optional() private readonly settlementService?: LeaveSettlementService,
    @Optional() private readonly accrualService?: LeaveMonthlyAccrualService,
  ) {}

  private assertAdmin(auth: EmployeeAuthContext, action: string): void {
    const roles = (auth?.roles ?? []).map((r) => String(r).toUpperCase());
    if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) {
      throw new AppException(
        ErrorCodes.FORBIDDEN,
        `Only Administrators can ${action}`,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private hasElevatedAccess(auth: EmployeeAuthContext): boolean {
    const roles = (auth?.roles ?? []).map((r) => String(r).toUpperCase());
    return roles.some((r) =>
      ['ADMIN', 'SUPER_ADMIN', 'HR', 'HR_ADMIN', 'MANAGER'].includes(r),
    );
  }

  private async resolveTargetEmployee(
    auth: EmployeeAuthContext,
    requestedEmployeeId?: string,
    forbiddenMessage = 'Employees can only view or manage their own leave records',
  ): Promise<string> {
    if (typeof this.leaveService.resolveAuthorizedTargetEmployee === 'function') {
      return this.leaveService.resolveAuthorizedTargetEmployee(
        auth,
        requestedEmployeeId,
        forbiddenMessage,
      );
    }
    if (!requestedEmployeeId || requestedEmployeeId === auth.employeeId) {
      return auth.employeeId;
    }
    if (!this.hasElevatedAccess(auth)) {
      throw new AppException(
        ErrorCodes.FORBIDDEN,
        forbiddenMessage,
        HttpStatus.FORBIDDEN,
      );
    }
    return requestedEmployeeId;
  }

  private resolveRequestedCompany(auth: EmployeeAuthContext, requestedCompanyId?: string): string | undefined {
    if (!requestedCompanyId) return undefined;
    const roles = (auth?.roles ?? []).map((r) => String(r).toUpperCase());
    if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) {
      throw new AppException(
        ErrorCodes.FORBIDDEN,
        'Only Administrators can specify cross-company scope',
        HttpStatus.FORBIDDEN,
      );
    }
    return this.policyService.normalizeCompanyId(requestedCompanyId);
  }

  @Get('balances')
  async getBalances(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
    @Query('year') year?: string,
    @Query('companyId') companyId?: string,
  ) {
    const targetEmp = await this.resolveTargetEmployee(auth, employeeId);
    const resolvedComp = this.resolveRequestedCompany(auth, companyId);
    const parsedYear = year ? parseInt(year, 10) : undefined;
    return this.leaveService.getBalances(targetEmp, parsedYear, resolvedComp);
  }

  @Get('summary/yearly')
  async getYearlySummary(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
    @Query('year') year?: string,
    @Query('companyId') companyId?: string,
  ) {
    const targetEmp = await this.resolveTargetEmployee(auth, employeeId);
    const resolvedComp = this.resolveRequestedCompany(auth, companyId);
    const parsedYear = year ? parseInt(year, 10) : undefined;
    return this.leaveService.getYearlySummary(targetEmp, parsedYear, resolvedComp);
  }

  @Get('history')
  async getHistory(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
    @Query('year') year?: string,
    @Query('leaveYearKey') leaveYearKey?: string,
    @Query('leaveType') leaveType?: string,
    @Query('transactionType') transactionType?: string,
    @Query('status') status?: string,
    @Query('companyId') companyId?: string,
  ) {
    const targetEmp = await this.resolveTargetEmployee(auth, employeeId);
    const resolvedComp = this.resolveRequestedCompany(auth, companyId);
    const parsedYear = year ? parseInt(year, 10) : undefined;
    return this.leaveService.getHistory(
      targetEmp,
      {
        year: parsedYear,
        leaveYearKey,
        leaveType,
        transactionType,
        status,
      },
      resolvedComp,
    );
  }

  @Get('preview')
  async previewLeave(
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('leaveType') leaveType: string = SYSTEM_LEAVE_TYPES.CASUAL,
    @Query('dayType') dayType: LeaveDayType = LeaveDayType.FULL_DAY,
    @Query('companyId') companyId?: string,
  ) {
    return this.leaveService.previewLeave(
      startDate,
      endDate,
      leaveType,
      dayType,
      companyId || 'DEFAULT',
    );
  }

  @Get('policies')
  async listPolicies(
    @Query('includeInactive') includeInactive?: string,
    @Query('companyId') companyId?: string,
  ) {
    return this.policyService.getPolicies(includeInactive === 'true', companyId || 'DEFAULT');
  }

  @Get('policies/audit-logs')
  async getPolicyAuditLogs(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
    @Query('leaveType') leaveType?: string,
  ) {
    this.assertAdmin(auth, 'view leave policy audit logs');
    return this.policyService.getPolicyAuditLogs(companyId || 'DEFAULT', leaveType);
  }

  @Get('policies/:leaveType/versions')
  async getPolicyVersions(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('leaveType') leaveType: string,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'view leave policy versions');
    return this.policyService.getPolicyVersions(leaveType, companyId || 'DEFAULT');
  }

  @Post('policies')
  @HttpCode(HttpStatus.CREATED)
  @ApiMessage('Leave policy created')
  async createPolicy(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: CreateLeavePolicyDto,
  ) {
    this.assertAdmin(auth, 'create leave policies');
    return this.policyService.createPolicy(
      dto,
      { userId: auth?.userId || auth?.employeeId },
      dto.companyId || 'DEFAULT',
    );
  }

  @Patch('policies/:leaveType')
  @ApiMessage('Leave policy updated')
  async updatePolicy(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('leaveType') leaveType: string,
    @Body() dto: UpdateLeavePolicyDto,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'modify leave policies');
    return this.policyService.updatePolicy(
      leaveType,
      dto,
      { userId: auth?.userId || auth?.employeeId },
      companyId || 'DEFAULT',
    );
  }

  @Delete('policies/:leaveType')
  @ApiMessage('Leave policy deleted')
  async deletePolicy(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('leaveType') leaveType: string,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'delete leave policies');
    return this.policyService.deletePolicy(
      leaveType,
      { userId: auth?.userId || auth?.employeeId },
      companyId || 'DEFAULT',
    );
  }

  @Post('accrual/run')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Monthly leave accrual executed')
  async runMonthlyAccrual(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'execute monthly leave accrual');
    if (!this.accrualService) {
      throw new AppException(
        ErrorCodes.INTERNAL_ERROR,
        'Monthly accrual service unavailable',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return this.accrualService.runAccrualForCompany({
      companyId: companyId || 'DEFAULT',
      triggeredBy: 'ADMIN',
    });
  }

  @Get('accrual/runs')
  async listAccrualRuns(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'view monthly leave accrual runs');
    if (!this.accrualService) return [];
    return this.accrualService.listAccrualRuns(companyId || 'DEFAULT');
  }

  @Get('company-rules')
  async getCompanyRules(@Query('companyId') companyId?: string) {
    if (!this.settlementService) {
      return {
        companyId: companyId || 'DEFAULT',
        monthlyAccrualEnabled: true,
        newJoinerProbationMonths: 0,
        newJoinerMaxPerMonth: null,
      };
    }
    return this.settlementService.getCompanyLeaveRules(companyId || 'DEFAULT');
  }

  @Patch('company-rules')
  @ApiMessage('Company leave rules updated')
  async updateCompanyRules(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: UpdateCompanyLeaveRulesDto,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'modify company leave rules');
    if (!this.settlementService) {
      throw new AppException(
        ErrorCodes.INTERNAL_ERROR,
        'Leave settlement service unavailable',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return this.settlementService.updateCompanyLeaveRules(
      dto,
      { userId: auth?.userId || auth?.employeeId },
      companyId || 'DEFAULT',
    );
  }

  @Get('holidays')
  async listHolidays(
    @Query('year') year?: string,
    @Query('companyId') companyId?: string,
  ) {
    const parsedYear = year ? parseInt(year, 10) : undefined;
    return this.policyService.listHolidays(parsedYear, companyId || 'DEFAULT');
  }

  @Post('holidays')
  @HttpCode(HttpStatus.CREATED)
  @ApiMessage('Public holiday saved')
  async createHoliday(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: CreatePublicHolidayDto,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'manage public holidays');
    return this.policyService.createHoliday(dto, companyId || 'DEFAULT');
  }

  @Delete('holidays/:id')
  @ApiMessage('Public holiday deleted')
  async deleteHoliday(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
    @Query('companyId') companyId?: string,
  ) {
    this.assertAdmin(auth, 'delete public holidays');
    return this.policyService.deleteHoliday(id, companyId || 'DEFAULT');
  }

  @Post('balances/adjust')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Leave balance updated')
  async adjustBalance(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: AdjustLeaveBalanceDto,
  ) {
    this.assertAdmin(auth, 'adjust employee leave quotas');
    return this.leaveService.adjustBalance(dto, auth?.userId || auth?.employeeId);
  }

  @Get('today')
  async getTodayApproved(@Query('date') date?: string) {
    return this.leaveService.getTodayApprovedLeaves(date);
  }

  @Get('calendar')
  async getTeamCalendar(
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
    @Query('companyId') companyId?: string,
  ) {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const defaultStart = `${y}-${m}-01`;
    const lastDay = new Date(Date.UTC(y, now.getUTCMonth() + 1, 0)).getUTCDate();
    const defaultEnd = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;
    return this.leaveService.getTeamCalendar(
      startDate || defaultStart,
      endDate || defaultEnd,
      companyId || 'DEFAULT',
    );
  }

  @Get('my')
  async getMyLeaves(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
  ) {
    const targetEmp = await this.resolveTargetEmployee(auth, employeeId);
    return this.leaveService.getMyLeaves(targetEmp);
  }

  @Post('apply')
  @HttpCode(HttpStatus.CREATED)
  @ApiMessage('Leave request submitted successfully')
  async applyLeave(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: ApplyLeaveDto,
  ) {
    const targetEmp = await this.resolveTargetEmployee(
      auth,
      dto.employeeId,
      'Employees can only apply for their own leave',
    );
    return this.leaveService.applyLeave(targetEmp, dto);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Leave decision recorded')
  async reviewLeave(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
    @Body() dto: ReviewDecisionDto,
  ) {
    const reviewerId = auth?.userId || auth?.employeeId || 'HR_ADMIN';
    return this.leaveService.reviewLeave(id, reviewerId, dto, {
      userId: auth?.userId,
      employeeId: auth?.employeeId,
      roles: auth?.roles,
    });
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Leave request cancelled')
  async cancelLeave(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
    @Body() dto?: CancelLeaveDto,
  ) {
    return this.leaveService.cancelLeave(id, auth.employeeId, dto);
  }

  @Get()
  async listLeaves(
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('hrEmail') hrEmail?: string,
    @Query('companyId') companyId?: string,
  ) {
    const parsedStatus =
      status && Object.values(ApprovalStatus).includes(status.toUpperCase() as ApprovalStatus)
        ? (status.toUpperCase() as ApprovalStatus)
        : undefined;
    return this.leaveService.listLeaves(parsedStatus, employeeId, hrEmail, companyId);
  }
}

