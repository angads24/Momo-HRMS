import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ApprovalStatus } from '@prisma/client';
import { ApiMessage } from '../../common/decorators/api-message.decorator';
import { CurrentEmployee } from '../../common/decorators/current-employee.decorator';
import { ErrorCodes } from '../../common/constants/error-codes';
import { AppException } from '../../common/exceptions/app.exception';
import { EmployeeAuthContext } from '../../common/interfaces/employee-auth-context.interface';
import { RequestCompOffDto } from '../dto/comp-off.dto';
import { ReviewDecisionDto } from '../dto/leave.dto';
import { CompOffService } from '../services/comp-off.service';

@ApiTags('comp-offs')
@Controller('comp-offs')
export class CompOffController {
  constructor(private readonly compOffService: CompOffService) {}

  private hasElevatedAccess(auth: EmployeeAuthContext): boolean {
    const roles = (auth?.roles ?? []).map((r) => String(r).toUpperCase());
    return roles.some((r) =>
      ['ADMIN', 'SUPER_ADMIN', 'HR', 'HR_ADMIN', 'MANAGER'].includes(r),
    );
  }

  private async resolveTargetEmployee(
    auth: EmployeeAuthContext,
    requestedEmployeeId?: string,
    forbiddenMessage = 'Employees can only view or request their own Comp-Off records',
  ): Promise<string> {
    if (typeof this.compOffService.resolveAuthorizedTargetEmployee === 'function') {
      return this.compOffService.resolveAuthorizedTargetEmployee(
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

  @Get('eligible')
  async getEligibleDates(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
  ) {
    const targetEmp = await this.resolveTargetEmployee(auth, employeeId);
    return this.compOffService.getEligibleDates(targetEmp);
  }

  @Get('my')
  async getMyCompOffs(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Query('employeeId') employeeId?: string,
  ) {
    const targetEmp = await this.resolveTargetEmployee(auth, employeeId);
    return this.compOffService.getMyCompOffs(targetEmp);
  }

  @Post('request')
  @HttpCode(HttpStatus.CREATED)
  @ApiMessage('Comp-Off grant request submitted successfully')
  async requestCompOff(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Body() dto: RequestCompOffDto,
  ) {
    const targetEmp = await this.resolveTargetEmployee(
      auth,
      dto.employeeId,
      'Employees can only request Comp-Off for themselves',
    );
    return this.compOffService.requestCompOff(targetEmp, dto);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Comp-Off decision recorded')
  async reviewCompOff(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
    @Body() dto: ReviewDecisionDto,
  ) {
    const reviewerId = auth?.userId || auth?.employeeId || 'HR_ADMIN';
    return this.compOffService.reviewCompOff(id, reviewerId, dto, {
      userId: auth?.userId,
      employeeId: auth?.employeeId,
      roles: auth?.roles,
    });
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiMessage('Comp-Off request cancelled')
  async cancelCompOff(
    @CurrentEmployee() auth: EmployeeAuthContext,
    @Param('id') id: string,
  ) {
    return this.compOffService.cancelCompOff(id, auth.employeeId);
  }

  @Get()
  async listCompOffs(
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('hrEmail') hrEmail?: string,
  ) {
    const parsedStatus =
      status && Object.values(ApprovalStatus).includes(status.toUpperCase() as ApprovalStatus)
        ? (status.toUpperCase() as ApprovalStatus)
        : undefined;
    return this.compOffService.listCompOffs(parsedStatus, employeeId, hrEmail);
  }
}

