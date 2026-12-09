import { CanActivate, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// A route guard runs before the route's interceptors, so FileInterceptor (multer) never
// buffers the body of a request this refuses. Keep it on the handler, not in the body.
@Injectable()
export class JtlUploadEnabledGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(): boolean {
    if (this.config.get<string>('JTL_UPLOAD_ENABLED', 'false') !== 'true') {
      throw new ForbiddenException('JTL upload is disabled');
    }
    return true;
  }
}
