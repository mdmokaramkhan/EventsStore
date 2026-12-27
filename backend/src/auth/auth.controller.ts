import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser, type Me, Public } from './access.js';
import { AuthService, SESSION_MS } from './auth.service.js';
import { COOKIE, cookieOptions, sessionToken } from './session.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: any, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { me, token } = await this.auth.login(body?.email, body?.password, request.socket.remoteAddress ?? '');
    response.cookie(COOKIE, token, { ...cookieOptions(), maxAge: SESSION_MS });
    return me;
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(sessionToken(request.headers.cookie));
    response.clearCookie(COOKIE, cookieOptions());
  }

  @Get('me')
  me(@CurrentUser() me: Me) {
    return me;
  }
}
