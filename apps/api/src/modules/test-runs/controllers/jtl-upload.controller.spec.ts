import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { JtlUploadEnabledGuard } from '../guards/jtl-upload-enabled.guard';
import { JtlUploadController } from './jtl-upload.controller';

// The flag is a deployment setting. It is enforced by a route guard, which Nest runs
// before the multer interceptor, so a disabled endpoint refuses without buffering the body.
describe('JtlUploadEnabledGuard', () => {
  const guardWith = (flag?: string) =>
    new JtlUploadEnabledGuard({
      get: (_key: string, fallback: string) => flag ?? fallback,
    } as unknown as ConfigService);

  it('refuses when JTL_UPLOAD_ENABLED is unset (default false)', () => {
    expect(() => guardWith().canActivate()).toThrow(ForbiddenException);
  });

  it('refuses when JTL_UPLOAD_ENABLED is false', () => {
    expect(() => guardWith('false').canActivate()).toThrow(ForbiddenException);
  });

  it('allows the request when JTL_UPLOAD_ENABLED is true', () => {
    expect(guardWith('true').canActivate()).toBe(true);
  });
});

describe('JtlUploadController wiring', () => {
  it('guards the upload handler with JtlUploadEnabledGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, JtlUploadController.prototype.uploadJtl);
    expect(guards).toContain(JtlUploadEnabledGuard);
  });
});
