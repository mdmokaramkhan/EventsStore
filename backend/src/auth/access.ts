import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';

export const ADMIN_ID = '00000000-0000-0000-0000-000000000001';

export interface Me {
  id: string;
  email: string;
  isAdmin: boolean;
}

/** Read per request: the settings file is loaded after this module is imported. */
export const dashboardOrigin = () => (process.env.DASHBOARD_ORIGIN || 'http://localhost:4002').replace(/\/+$/, '');

// Every route needs a session unless it carries one of these.
export const ACCESS = 'access';
/** No session, but the dashboard's Origin is still checked. */
export const Public = () => SetMetadata(ACCESS, 'public');
/** Event senders: no session, no Origin check, cookies never read. */
export const Sender = () => SetMetadata(ACCESS, 'sender');
export const AdminOnly = () => SetMetadata(ACCESS, 'admin');

export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext): Me => context.switchToHttp().getRequest().me);
