import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/db.js';
import { JWT_SECRET, JWT_EXPIRES_IN } from '../config/jwt.js';
import { createAuditLog } from '../services/auditService.js';
import { AuthRequest } from '../middleware/auth.js';
import { notifyLiveSync } from '../services/liveSyncService.js';

function parseClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  if (Array.isArray(xff) && xff.length > 0) {
    return String(xff[0]).trim();
  }
  return String(req.ip || '').replace(/^::ffff:/, '') || 'Unknown';
}

function parseDeviceInfo(req: Request) {
  const ua = String(req.headers['user-agent'] || '');
  const uaLower = ua.toLowerCase();

  let os = 'Unknown OS';
  if (uaLower.includes('windows nt')) os = 'Windows';
  else if (uaLower.includes('android')) os = 'Android';
  else if (uaLower.includes('iphone')) os = 'iPhone (iOS)';
  else if (uaLower.includes('ipad')) os = 'iPadOS';
  else if (uaLower.includes('mac os x')) os = 'macOS';
  else if (uaLower.includes('linux')) os = 'Linux';

  let browser = 'Web Browser';
  if (uaLower.includes('edg/')) browser = 'Microsoft Edge';
  else if (uaLower.includes('opr/') || uaLower.includes('opera')) browser = 'Opera';
  else if (uaLower.includes('chrome/') || uaLower.includes('crios/')) browser = 'Chrome';
  else if (uaLower.includes('firefox/') || uaLower.includes('fxios/')) browser = 'Firefox';
  else if (uaLower.includes('safari/') && !uaLower.includes('chrome')) browser = 'Safari';
  else if (uaLower.includes('okhttp') || uaLower.includes('dalvik') || uaLower.includes('wv')) browser = 'SAFAL Android App';

  let deviceType = 'DESKTOP';
  if (uaLower.includes('ipad') || uaLower.includes('tablet')) deviceType = 'TABLET';
  else if (uaLower.includes('mobile') || uaLower.includes('android') || uaLower.includes('iphone')) deviceType = 'MOBILE';

  const deviceName = `${browser} on ${os}`;
  return {
    deviceName,
    browser,
    os,
    deviceType,
    userAgent: ua.slice(0, 400) || null,
    ipAddress: parseClientIp(req),
  };
}

export async function revokeUserSessions(userId: string, reason = 'PASSWORD_RESET') {
  try {
    await prisma.userSession.updateMany({
      where: { userId, isActive: true },
      data: {
        isActive: false,
        revokedAt: new Date(),
        revokedReason: reason,
      },
    });
  } catch (err) {
    console.warn('[Session] Failed to revoke sessions:', err);
  }
}

export async function login(req: Request, res: Response) {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const loginIdentifier = email.trim();
    const cleanEmail = loginIdentifier.toLowerCase();
    const cleanPassword = typeof password === 'string' ? password.trim() : password;
    const isVendorId = /^VND-\d+$/i.test(loginIdentifier);
    const isEmployeeId = /^EMP-\d+$/i.test(loginIdentifier);
    const isBuyerId = /^(?:BUY|BUYER)-\d+$/i.test(loginIdentifier);
    const isPhoneLogin = /^[+\d][\d\s()-]{6,}$/.test(loginIdentifier);

    // Support common aliases/typos for admin (safal vs safel, 'admin', 'shanker')
    const emailVariants = [cleanEmail];
    if (cleanEmail === 'safalexportandimportpvtltd@gmail.com') {
      emailVariants.push('safelexportandimportpvtltd@gmail.com');
    } else if (cleanEmail === 'safelexportandimportpvtltd@gmail.com') {
      emailVariants.push('safalexportandimportpvtltd@gmail.com');
    }

    const emailConditions = emailVariants.flatMap((em) => [
      { email: em },
      { email: { equals: em, mode: 'insensitive' as const } },
    ]);

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          ...emailConditions,
          ...(cleanEmail === 'admin' || cleanEmail === 'shanker' ? [{ role: 'ADMIN' as const }] : []),
          ...(isVendorId ? [{ vendorProfile: { vendorId: loginIdentifier.toUpperCase() } }] : []),
          ...(isEmployeeId ? [{ employee: { employeeId: loginIdentifier.toUpperCase() } }] : []),
          ...(isBuyerId ? [{ buyerProfile: { buyerCode: loginIdentifier.toUpperCase() } }] : []),
          ...(isPhoneLogin
            ? [{ phone: loginIdentifier }, { buyerProfile: { mobile: loginIdentifier } }]
            : []),
        ],
      },
      include: {
        accountantProfile: true,
        employee: true,
        vendorProfile: true,
        buyerProfile: true,
      },
    });

    if (!user) {
      await createAuditLog({
        userName: email,
        userRole: 'UNKNOWN',
        action: 'FAILED_LOGIN',
        entityType: 'AUTH',
        details: 'User not found',
        ipAddress: req.ip,
      });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const isVendorSuspended =
      user.role === 'VENDOR' &&
      (user.vendorProfile?.status === 'SUSPENDED' || !user.isActive);

    if (isVendorSuspended) {
      await createAuditLog({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        action: 'FAILED_LOGIN',
        entityType: 'AUTH',
        details: 'Suspended vendor login attempt - Server Under Maintenance',
        ipAddress: req.ip,
      });
      return res.status(403).json({
        error: 'SERVER_UNDER_MAINTENANCE',
        message: 'Server Under Maintenance. The vendor procurement portal is temporarily under scheduled maintenance. Please contact Safal Administration.',
        underMaintenance: true,
        isSuspended: true,
      });
    }

    if (!user.isActive || (user.role === 'BUYER' && user.buyerProfile?.status !== 'ACTIVE')) {
      await createAuditLog({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        action: 'FAILED_LOGIN',
        entityType: 'AUTH',
        details: user.role === 'BUYER' ? 'Buyer account is inactive or deactivated' : 'Account is deactivated',
        ipAddress: req.ip,
      });
      return res.status(403).json({ error: 'Account has been deactivated. Please contact Admin.' });
    }

    // Strict password verification (case-sensitive; only supports optional outer whitespace trim)
    let isMatch = await bcrypt.compare(password, user.passwordHash);

    if (!isMatch && typeof password === 'string' && cleanPassword !== password) {
      isMatch = await bcrypt.compare(cleanPassword, user.passwordHash);
    }

    if (!isMatch) {
      await createAuditLog({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        action: 'FAILED_LOGIN',
        entityType: 'AUTH',
        details: 'Incorrect password entered',
        ipAddress: req.ip,
      });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Update last login
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    // Create per-device session record so Admin can inspect & remotely log out active devices
    const deviceInfo = parseDeviceInfo(req);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const session = await prisma.userSession.create({
      data: {
        userId: user.id,
        deviceName: deviceInfo.deviceName,
        browser: deviceInfo.browser,
        os: deviceInfo.os,
        deviceType: deviceInfo.deviceType,
        userAgent: deviceInfo.userAgent,
        ipAddress: deviceInfo.ipAddress,
        isActive: true,
        expiresAt,
      },
    });

    // Include password hash signature and sessionId in token to invalidate revoked devices & old passwords
    const pwdSig = user.passwordHash.slice(-10);
    const token = jwt.sign({ userId: user.id, role: user.role, pwdSig, sessionId: session.id }, JWT_SECRET, {
      expiresIn: JWT_EXPIRES_IN as any,
    });

    await createAuditLog({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      action: 'LOGIN_SUCCESS',
      entityType: 'AUTH',
      details: `User logged in successfully (${deviceInfo.deviceName})`,
      ipAddress: deviceInfo.ipAddress,
    });

    return res.json({
      token,
      sessionId: session.id,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        department: user.department,
        designation: user.designation,
        phone: user.phone,
        isActive: user.isActive,
        accountantProfile: user.accountantProfile,
        employee: user.employee
          ? {
              id: user.employee.id,
              employeeId: user.employee.employeeId,
              fullName: user.employee.fullName,
              department: user.employee.department,
              designation: user.employee.designation,
              wageType: user.employee.wageType,
              baseWageRate: Number(user.employee.baseWageRate || 0),
              status: user.employee.status,
              isSalesEmployee: Boolean(user.employee.isSalesEmployee),
              canViewBuyerFinancials: Boolean(user.employee.canViewBuyerFinancials),
              canCreateOrderRequests: Boolean(user.employee.canCreateOrderRequests),
            }
          : null,
        vendorProfile: user.vendorProfile
          ? {
              id: user.vendorProfile.id,
              vendorId: user.vendorProfile.vendorId,
              businessName: user.vendorProfile.businessName,
              primaryLocation: user.vendorProfile.primaryLocation,
              isKycLocked: user.vendorProfile.isKycLocked,
              status: user.vendorProfile.status,
            }
          : null,
        buyerProfile: user.buyerProfile
          ? {
              id: user.buyerProfile.id,
              buyerCode: user.buyerProfile.buyerCode,
              businessName: user.buyerProfile.businessName,
              contactPerson: user.buyerProfile.contactPerson,
              mobile: user.buyerProfile.mobile,
              email: user.buyerProfile.email,
              address: user.buyerProfile.address,
              area: user.buyerProfile.area,
              city: user.buyerProfile.city,
              gstNumber: user.buyerProfile.gstNumber,
              category: user.buyerProfile.category,
              status: user.buyerProfile.status,
              registrationDate: user.buyerProfile.registrationDate,
            }
          : null,
      },
    });
  } catch (error: any) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Internal server error during authentication' });
  }
}

export async function getCurrentUser(req: AuthRequest, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthenticated' });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: {
        accountantProfile: true,
        employee: true,
        vendorProfile: true,
        buyerProfile: true,
      },
    });

    if (user && user.role === 'VENDOR' && (user.vendorProfile?.status === 'SUSPENDED' || !user.isActive)) {
      return res.status(403).json({
        error: 'SERVER_UNDER_MAINTENANCE',
        message: 'Server Under Maintenance. The vendor procurement portal is temporarily under scheduled maintenance. Please contact Safal Administration.',
        underMaintenance: true,
        isSuspended: true,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          isActive: false,
          vendorProfile: user.vendorProfile
            ? {
                id: user.vendorProfile.id,
                vendorId: user.vendorProfile.vendorId,
                businessName: user.vendorProfile.businessName,
                status: 'SUSPENDED',
              }
            : null,
        },
      });
    }

    if (!user || !user.isActive) {
      return res.status(404).json({ error: 'User not found or inactive' });
    }

    return res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        department: user.department,
        designation: user.designation,
        phone: user.phone,
        isActive: user.isActive,
        accountantProfile: user.accountantProfile,
        employee: user.employee
          ? {
              id: user.employee.id,
              employeeId: user.employee.employeeId,
              fullName: user.employee.fullName,
              department: user.employee.department,
              designation: user.employee.designation,
              wageType: user.employee.wageType,
              baseWageRate: Number(user.employee.baseWageRate || 0),
              status: user.employee.status,
              isSalesEmployee: Boolean(user.employee.isSalesEmployee),
              canViewBuyerFinancials: Boolean(user.employee.canViewBuyerFinancials),
              canCreateOrderRequests: Boolean(user.employee.canCreateOrderRequests),
            }
          : null,
        vendorProfile: user.vendorProfile
          ? {
              id: user.vendorProfile.id,
              vendorId: user.vendorProfile.vendorId,
              businessName: user.vendorProfile.businessName,
              primaryLocation: user.vendorProfile.primaryLocation,
              isKycLocked: user.vendorProfile.isKycLocked,
              status: user.vendorProfile.status,
            }
          : null,
        buyerProfile: user.buyerProfile
          ? {
              id: user.buyerProfile.id,
              buyerCode: user.buyerProfile.buyerCode,
              businessName: user.buyerProfile.businessName,
              contactPerson: user.buyerProfile.contactPerson,
              mobile: user.buyerProfile.mobile,
              email: user.buyerProfile.email,
              address: user.buyerProfile.address,
              area: user.buyerProfile.area,
              city: user.buyerProfile.city,
              gstNumber: user.buyerProfile.gstNumber,
              category: user.buyerProfile.category,
              status: user.buyerProfile.status,
              registrationDate: user.buyerProfile.registrationDate,
            }
          : null,
      },
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to retrieve profile' });
  }
}

export async function logout(req: AuthRequest, res: Response) {
  if (req.sessionId) {
    await prisma.userSession
      .update({
        where: { id: req.sessionId },
        data: { isActive: false, revokedAt: new Date(), revokedReason: 'USER_LOGOUT' },
      })
      .catch(() => {});
  }
  if (req.user) {
    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'LOGOUT',
      entityType: 'AUTH',
      details: 'User logged out',
      ipAddress: parseClientIp(req),
    });
  }
  return res.json({ message: 'Logged out successfully' });
}

export async function resetPassword(req: AuthRequest, res: Response) {
  try {
    const { userId, newPassword, currentPassword } = req.body;
    const targetUserId = userId || req.user?.id;

    if (!targetUserId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    // Role check: Buyers are read-only; only Admin resets buyer passwords
    if (req.user?.role === 'BUYER') {
      return res.status(403).json({ error: 'Buyers cannot change passwords directly. Please contact SAFAL Administration.' });
    }

    // Role check: Only ADMIN can reset other users' passwords
    if (req.user?.role !== 'ADMIN' && req.user?.id !== targetUserId) {
      return res.status(403).json({ error: 'Unauthorized to reset password for other users' });
    }

    const user = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // If regular user, verify current password
    if (req.user?.role !== 'ADMIN' && req.user?.id === targetUserId) {
      if (!currentPassword) {
        return res.status(400).json({ error: 'Current password is required' });
      }
      const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!isMatch) {
        return res.status(400).json({ error: 'Current password does not match' });
      }
    }

    const cleanPassword = typeof newPassword === 'string' ? newPassword.trim() : '';
    if (!cleanPassword || cleanPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }

    const hashedPassword = await bcrypt.hash(cleanPassword, 10);

    // Also normalize legacy email typo if resetting admin
    const updateData: any = { passwordHash: hashedPassword };
    if (user.role === 'ADMIN' && user.email === 'safelexportandimportpvtltd@gmail.com') {
      updateData.email = 'safalexportandimportpvtltd@gmail.com';
    }

    await prisma.user.update({
      where: { id: targetUserId },
      data: updateData,
    });

    // Revoke ALL active device sessions for this user whenever their password is changed
    await revokeUserSessions(targetUserId, 'PASSWORD_RESET');

    // Generate fresh session + token with the new password signature for the acting user if changing own password
    const newPwdSig = hashedPassword.slice(-10);
    let newToken: string | undefined = undefined;
    if (req.user?.id === targetUserId) {
      const deviceInfo = parseDeviceInfo(req);
      const freshSession = await prisma.userSession.create({
        data: {
          userId: targetUserId,
          deviceName: deviceInfo.deviceName,
          browser: deviceInfo.browser,
          os: deviceInfo.os,
          deviceType: deviceInfo.deviceType,
          userAgent: deviceInfo.userAgent,
          ipAddress: deviceInfo.ipAddress,
          isActive: true,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      });
      newToken = jwt.sign(
        { userId: targetUserId, role: user.role, pwdSig: newPwdSig, sessionId: freshSession.id },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN as any }
      );
    }

    // Force real-time logout across all open browser sessions connected via SSE
    try {
      notifyLiveSync({
        type: 'AUTH_FORCE_LOGOUT',
        entityId: targetUserId,
        metadata: {
          targetUserId,
          newPwdSig,
          message: 'Password has been changed. All sessions using the old password have been logged out.',
        },
      });
    } catch (err) {
      console.warn('[LiveSync] Failed to broadcast AUTH_FORCE_LOGOUT:', err);
    }

    await createAuditLog({
      userId: req.user?.id,
      userName: req.user?.name || 'System',
      userRole: req.user?.role || 'SYSTEM',
      action: 'PASSWORD_RESET',
      entityType: 'USER',
      entityId: targetUserId,
      details: `Password reset for user ${user.email}. All sessions with old password terminated.`,
      ipAddress: req.ip,
    });

    return res.json({
      message: 'Password updated successfully. All sessions with the old password have been terminated.',
      token: newToken,
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to reset password' });
  }
}

export async function getActiveSessions(req: AuthRequest, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthenticated' });
    }

    const isAdmin = req.user.role === 'ADMIN';
    const scope = String(req.query.scope || (isAdmin ? 'all' : 'self')).toLowerCase();
    const filterUserId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';

    const where: any = {
      isActive: true,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    };

    if (!isAdmin || scope === 'self') {
      where.userId = req.user.id;
    } else if (scope === 'admin') {
      where.user = { role: 'ADMIN' };
    } else if (filterUserId) {
      where.userId = filterUserId;
    }

    const sessions = await prisma.userSession.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            department: true,
            designation: true,
          },
        },
      },
      orderBy: [{ lastActiveAt: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });

    const recentHistory = isAdmin
      ? await prisma.userSession.findMany({
          where: {
            isActive: false,
            ...(scope === 'admin' ? { user: { role: 'ADMIN' } } : filterUserId ? { userId: filterUserId } : {}),
          },
          include: {
            user: {
              select: { id: true, name: true, email: true, role: true },
            },
          },
          orderBy: { revokedAt: 'desc' },
          take: 25,
        })
      : [];

    const mapped = sessions.map((s) => ({
      id: s.id,
      userId: s.userId,
      user: s.user,
      deviceName: s.deviceName,
      browser: s.browser,
      os: s.os,
      deviceType: s.deviceType,
      ipAddress: s.ipAddress,
      isCurrent: s.id === req.sessionId,
      lastActiveAt: s.lastActiveAt,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
    }));

    return res.json({
      sessions: mapped,
      recentRevoked: recentHistory.map((s) => ({
        id: s.id,
        userId: s.userId,
        user: s.user,
        deviceName: s.deviceName,
        ipAddress: s.ipAddress,
        revokedAt: s.revokedAt,
        revokedReason: s.revokedReason,
        createdAt: s.createdAt,
      })),
      currentSessionId: req.sessionId || null,
    });
  } catch (error) {
    console.error('getActiveSessions error:', error);
    return res.status(500).json({ error: 'Failed to load active sessions' });
  }
}

export async function revokeSession(req: AuthRequest, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthenticated' });
    }

    const { sessionId } = req.params;
    const session = await prisma.userSession.findUnique({
      where: { id: sessionId },
      include: { user: { select: { id: true, name: true, email: true, role: true } } },
    });

    if (!session) {
      return res.status(404).json({ error: 'Device session not found' });
    }

    if (req.user.role !== 'ADMIN' && session.userId !== req.user.id) {
      return res.status(403).json({ error: 'Only Admin can log out another user device' });
    }

    const reason = req.user.role === 'ADMIN' && session.userId !== req.user.id ? 'ADMIN_FORCE_LOGOUT' : 'REMOTE_LOGOUT';

    await prisma.userSession.update({
      where: { id: sessionId },
      data: {
        isActive: false,
        revokedAt: new Date(),
        revokedReason: reason,
      },
    });

    notifyLiveSync({
      type: 'AUTH_FORCE_LOGOUT',
      entityId: session.userId,
      metadata: {
        targetUserId: session.userId,
        revokedSessionId: sessionId,
        message: 'This device was remotely logged out by SAFAL Administration.',
      },
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'SESSION_REVOKED',
      entityType: 'USER',
      entityId: session.userId,
      details: `Logged out device "${session.deviceName}" (${session.ipAddress || 'Unknown IP'}) for ${session.user?.email || session.userId}`,
      ipAddress: parseClientIp(req),
    });

    return res.json({
      message: `Logged out "${session.deviceName}" successfully.`,
      revokedSessionId: sessionId,
    });
  } catch (error) {
    console.error('revokeSession error:', error);
    return res.status(500).json({ error: 'Failed to revoke session' });
  }
}

export async function revokeOtherSessions(req: AuthRequest, res: Response) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthenticated' });
    }

    const requestedUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const targetUserId = requestedUserId && req.user.role === 'ADMIN' ? requestedUserId : req.user.id;
    const includeCurrent = Boolean(req.body?.includeCurrent) && req.user.role === 'ADMIN';

    if (requestedUserId && requestedUserId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only Admin can log out other user accounts' });
    }

    const keepSessionId = !includeCurrent && targetUserId === req.user.id ? req.sessionId : undefined;

    const result = await prisma.userSession.updateMany({
      where: {
        userId: targetUserId,
        isActive: true,
        ...(keepSessionId ? { id: { not: keepSessionId } } : {}),
      },
      data: {
        isActive: false,
        revokedAt: new Date(),
        revokedReason: targetUserId === req.user.id ? 'REVOKE_OTHER_DEVICES' : 'ADMIN_FORCE_LOGOUT_ALL',
      },
    });

    notifyLiveSync({
      type: 'AUTH_FORCE_LOGOUT',
      entityId: targetUserId,
      metadata: {
        targetUserId,
        keepSessionId,
        message: 'All other logged-in devices have been signed out by Administrator.',
      },
    });

    await createAuditLog({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'SESSIONS_REVOKED_BULK',
      entityType: 'USER',
      entityId: targetUserId,
      details: `Logged out ${result.count} other active device session(s) for user ${targetUserId}`,
      ipAddress: parseClientIp(req),
    });

    return res.json({
      message: `Logged out ${result.count} other active device(s).`,
      revokedCount: result.count,
    });
  } catch (error) {
    console.error('revokeOtherSessions error:', error);
    return res.status(500).json({ error: 'Failed to revoke other sessions' });
  }
}
