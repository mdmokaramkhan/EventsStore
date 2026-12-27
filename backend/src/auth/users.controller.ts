import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { AdminOnly } from './access.js';
import { UsersService } from './users.service.js';

@Controller('user')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @AdminOnly()
  @Get()
  list() {
    return this.users.list();
  }

  @AdminOnly()
  @Post()
  create(@Body() body: any) {
    return this.users.create(body?.email, body?.password);
  }

  @AdminOnly()
  @Put(':id/password')
  @HttpCode(204)
  setPassword(@Param('id') id: string, @Body() body: any) {
    return this.users.setPassword(id, body?.password);
  }

  @AdminOnly()
  @Post(':id/remove-access')
  @HttpCode(200)
  removeAccess(@Param('id') id: string) {
    return this.users.removeAccess(id);
  }

  @AdminOnly()
  @Post(':id/restore-access')
  @HttpCode(200)
  restoreAccess(@Param('id') id: string) {
    return this.users.restoreAccess(id);
  }
}
