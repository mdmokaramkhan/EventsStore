import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { CookieOptions } from 'express';
import { ACCESS, dashboardOrigin } from './access.js';
import { AuthService } from './auth.service.js';

export const COOKIE = 'es_session';

export const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  secure: process.env.COOKIE_SECURE === 'true',
});

export const sessionToken = (header: string | undefined) =>
  header
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);

/** Runs before every route. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.get<string | undefined>(ACCESS, context.getHandler());
    if (access === 'sender') return true;
    const request = context.switchToHttp().getRequest();
    // CSRF: only the dashboard's pages may change anything.
    if (!['GET', 'HEAD'].includes(request.method) && request.headers.origin !== dashboardOrigin()) {
      throw new ForbiddenException('This origin is not allowed');
    }
    if (access === 'public') return true;
    request.me = await this.auth.userFor(sessionToken(request.headers.cookie));
    if (access === 'admin' && !request.me.isAdmin) throw new ForbiddenException('Admin only');
    return true;
  }
}
