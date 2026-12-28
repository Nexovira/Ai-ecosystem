import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit as firestoreLimit,
} from "../lib/supabaseRecords";
import { db } from "../lib/supabaseRecords";
import {
  ManagementAuditRecord,
  ManagementDashboardMetrics,
  ManagementPermission,
  ManagementUserItem,
  hasManagementPermission,
  isManagementRole,
} from '../types/management';
import { UserProfile, UserRole, AccountStatus, ManagementRole } from '../types/auth';
import { commerceService } from './commerceService';
import { academyService } from './academyService';
import { servicesService } from './servicesService';
import { affiliateService } from './affiliateService';
import { notificationService } from './notificationService';

export class ManagementService {
  private auditLogsCache: ManagementAuditRecord[] = [];
  private usersCache: UserProfile[] = [];

  /**
   * Centralized Server-Authoritative Audit Logging.
   */
  async recordAuditLog(params: {
    actorId: string;
    actorEmail: string;
    actorRole: ManagementRole | string;
    action: string;
    targetType: string;
    targetId: string;
    previousState?: any;
    newState?: any;
    reason?: string;
    metadata?: Record<string, any>;
  }): Promise<ManagementAuditRecord> {
    const logId = `aud-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const record: ManagementAuditRecord = {
      id: logId,
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      previousState: params.previousState ?? null,
      newState: params.newState ?? null,
      reason: params.reason || '',
      metadata: params.metadata || {},
      timestamp: new Date().toISOString(),
    };

    this.auditLogsCache.unshift(record);

    try {
      await setDoc(doc(db, 'auditLogs', logId), record).catch(() => null);
    } catch {
      // Retained in memory cache
    }

    return record;
  }

  /**
   * Fetches audit records newest first.
   */
  async getAuditLogs(options?: {
    action?: string;
    targetType?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ logs: ManagementAuditRecord[]; total: number }> {
    let logs = [...this.auditLogsCache];
    try {
      const snap = await getDocs(collection(db, 'auditLogs')).catch(() => null);
      if (snap && snap.docs) {
        snap.forEach((d) => {
          const item = d.data() as ManagementAuditRecord;
          if (!logs.some((l) => l.id === item.id)) {
            logs.push(item);
          }
        });
      }
    } catch {
      // Safe fallback to local audit cache
    }

    logs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    if (options?.action && options.action !== 'ALL') {
      logs = logs.filter((l) => l.action === options.action);
    }
    if (options?.targetType && options.targetType !== 'ALL') {
      logs = logs.filter((l) => l.targetType === options.targetType);
    }

    const total = logs.length;
    const offset = options?.offset || 0;
    const max = options?.limit || 50;
    const paginated = logs.slice(offset, offset + max);

    return { logs: paginated, total };
  }

  /**
   * Aggregates real operational dashboard metrics from authoritative single sources of truth.
   */
  async getDashboardMetrics(): Promise<ManagementDashboardMetrics> {
    // 1. Users & Registration Metrics
    const users = await this.getAllUsers();
    const activeUsers = users.filter((u) => u.accountStatus === 'ACTIVE').length;
    const restrictedUsers = users.filter((u) => u.accountStatus === 'RESTRICTED').length;
    const suspendedUsers = users.filter((u) => u.accountStatus === 'SUSPENDED').length;
    const underReviewUsers = users.filter((u) => u.accountStatus === 'UNDER_REVIEW').length;
    const verifiedUsers = users.filter((u) => Boolean(u.emailVerified)).length;
    const pendingVerificationUsers = users.filter((u) => !u.emailVerified).length;

    const now = new Date();
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).getTime();
    const sevenDaysAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    const thirtyDaysAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;

    let newToday = 0;
    let newThisWeek = 0;
    let newThisMonth = 0;

    users.forEach((u) => {
      const createdTime = u.createdAt ? new Date(u.createdAt).getTime() : 0;
      if (createdTime >= startOfToday) newToday++;
      if (createdTime >= sevenDaysAgo) newThisWeek++;
      if (createdTime >= thirtyDaysAgo) newThisMonth++;
    });

    // 2. Marketplace & Products
    const products = await commerceService.getAllProductsForManagement();
    const activeProducts = products.filter((p) => p.productStatus === 'PUBLISHED' && p.isApproved).length;
    const pendingProducts = products.filter((p) => p.productStatus === 'DRAFT' || !p.isApproved).length;

    // 3. Orders
    const orders = await commerceService.getAllOrdersForManagement();
    const pendingPayment = orders.filter((o) => o.orderStatus === 'PENDING_PAYMENT').length;
    const paymentConfirmed = orders.filter((o) => o.orderStatus === 'PAYMENT_CONFIRMED').length;
    const processing = orders.filter((o) => o.orderStatus === 'PROCESSING').length;
    const shipped = orders.filter((o) => o.orderStatus === 'SHIPPED').length;
    const delivered = orders.filter((o) => o.orderStatus === 'DELIVERED').length;
    const cancelled = orders.filter((o) => o.orderStatus === 'CANCELLED' || o.orderStatus === 'REFUNDED').length;
    const totalRevenue = orders
      .filter((o) => o.paymentStatus === 'SUCCESS')
      .reduce((sum, o) => sum + o.total, 0);

    // 4. Sellers
    let totalSellers = 0;
    let verifiedSellers = 0;
    try {
      const sSnap = await getDocs(collection(db, 'sellers'));
      totalSellers = sSnap.size;
      sSnap.forEach((d) => {
        const s = d.data();
        if (s.verificationStatus === 'VERIFIED') verifiedSellers++;
      });
    } catch {
      // Graceful fallback
    }

    // 5. Academy
    const academyApps = academyService.getAllApplications('SUPER_ADMIN');
    const courses = academyService.getCourses();
    const acceptedApps = academyApps.filter((a) => a.application.status === 'ACCEPTED').length;
    const pendingApps = academyApps.filter((a) =>
      ['SUBMITTED', 'PAYMENT_PENDING', 'FORM_IN_PROGRESS', 'UNDER_REVIEW'].includes(a.application.status)
    ).length;

    // 6. Services & Experts
    const requests = await servicesService.getAllRequestsForManagement();
    const experts = await servicesService.getAllExpertsForManagement();
    const openRequests = requests.filter((r) => r.status === 'SUBMITTED' || r.status === 'UNDER_REVIEW').length;
    const assignedRequests = requests.filter((r) => r.status === 'ASSIGNED' || r.status === 'ACCEPTED').length;
    const inProgressRequests = requests.filter((r) => r.status === 'IN_PROGRESS').length;
    const completedRequests = requests.filter((r) => r.status === 'COMPLETED').length;
    const verifiedExperts = experts.filter((e) => e.verificationStatus === 'VERIFIED').length;

    // 7. Affiliates & Payouts
    const affApps = affiliateService.getAllApplications('SUPER_ADMIN');
    const payouts = affiliateService.getAllPayouts('SUPER_ADMIN');
    const approvedAffiliates = affApps.filter((a) => a.status === 'APPROVED').length;
    const pendingAffApps = affApps.filter((a) => a.status === 'PENDING_REVIEW').length;
    const pendingPayouts = payouts.filter((p) => p.status === 'REQUESTED' || p.status === 'UNDER_REVIEW').length;

    return {
      users: {
        total: users.length,
        verified: verifiedUsers,
        pendingVerification: pendingVerificationUsers,
        active: activeUsers,
        restricted: restrictedUsers,
        suspended: suspendedUsers,
        underReview: underReviewUsers,
        newToday,
        newThisWeek,
        newThisMonth,
      },
      marketplace: {
        totalProducts: products.length,
        activeProducts,
        pendingProducts,
        totalSellers,
        verifiedSellers,
      },
      orders: {
        totalOrders: orders.length,
        pendingPayment,
        paymentConfirmed,
        processing,
        shipped,
        delivered,
        cancelled,
        totalRevenue,
      },
      payments: {
        totalCount: orders.filter((o) => o.paymentStatus === 'SUCCESS').length,
        totalAmount: totalRevenue,
        verifiedCount: orders.filter((o) => o.paymentStatus === 'SUCCESS').length,
      },
      academy: {
        totalCourses: courses.length,
        publishedCourses: courses.filter((c) => c.status === 'PUBLISHED').length,
        totalApplications: academyApps.length,
        acceptedApplications: acceptedApps,
        pendingApplications: pendingApps,
      },
      services: {
        totalRequests: requests.length,
        openRequests,
        assignedRequests,
        inProgressRequests,
        completedRequests,
        totalExperts: experts.length,
        verifiedExperts,
      },
      affiliates: {
        totalApplications: affApps.length,
        approvedAffiliates,
        pendingApplications: pendingAffApps,
        pendingCommissionsAmount: 0,
        availableCommissionsAmount: 0,
        totalPayoutRequests: payouts.length,
        pendingPayoutRequests: pendingPayouts,
      },
      notifications: {
        unreadCount: 0,
      },
    };
  }

  /**
   * Helper to retrieve all user profiles from Firestore single source of truth.
   * Guarantees unique user identities with Firebase UID as the authoritative key.
   */
  async getAllUsers(): Promise<UserProfile[]> {
    const list: UserProfile[] = [];
    const seenUids = new Set<string>();

    try {
      const snap = await getDocs(collection(db, 'users')).catch(() => null);
      if (snap && snap.docs) {
        snap.forEach((d) => {
          const u = d.data() as UserProfile;
          const uid = u.userId || d.id;
          if (!seenUids.has(uid)) {
            seenUids.add(uid);
            list.push({
              ...u,
              userId: uid,
              emailVerified: Boolean(u.emailVerified),
              accountStatus: u.accountStatus || 'ACTIVE',
            });
          }
        });
      }
    } catch (err) {
      console.warn('Firestore getAllUsers fetch note:', err);
    }

    // Include cached profiles if any are missing from Firestore query
    for (const cached of this.usersCache) {
      if (!seenUids.has(cached.userId)) {
        seenUids.add(cached.userId);
        list.push({
          ...cached,
          emailVerified: Boolean(cached.emailVerified),
          accountStatus: cached.accountStatus || 'ACTIVE',
        });
      }
    }

    return list;
  }

  /**
   * Retrieves enriched user list with pagination and search.
   */
  async getUsersList(options?: {
    search?: string;
    status?: string;
    role?: string;
    limit?: number;
    offset?: number;
  }): Promise<{
    users: ManagementUserItem[];
    total: number;
    stats: {
      total: number;
      verified: number;
      pendingVerification: number;
      active: number;
      restricted: number;
      suspended: number;
      underReview: number;
      newToday: number;
      newThisWeek: number;
      newThisMonth: number;
    };
  }> {
    const rawUsers = await this.getAllUsers();
    const orders = await commerceService.getAllOrdersForManagement();
    const serviceRequests = await servicesService.getAllRequestsForManagement();
    const academyApps = academyService.getAllApplications('SUPER_ADMIN');

    let enriched: ManagementUserItem[] = rawUsers.map((u) => {
      const userOrders = orders.filter((o) => o.customerId === u.userId);
      const userServices = serviceRequests.filter((s) => s.customerId === u.userId);
      const userAcademy = academyApps.filter((a) => a.application.userId === u.userId);
      const affStatus = affiliateService.getAffiliateStatus(u.userId);

      const capabilities: string[] = ['CUSTOMER'];
      if (u.role === 'SELLER' || u.role === 'ADMIN' || u.role === 'SUPER_ADMIN') {
        capabilities.push('SELLER');
      }
      if (affStatus.status === 'APPROVED') {
        capabilities.push('AFFILIATE');
      }
      if (u.role === 'EXPERT') {
        capabilities.push('EXPERT');
      }
      if (isManagementRole(u.role)) {
        capabilities.push('MANAGEMENT');
      }

      return {
        userId: u.userId,
        fullName: u.fullName || 'Member',
        email: u.email,
        phoneNumber: u.phoneNumber,
        role: u.role,
        accountStatus: u.accountStatus || 'ACTIVE',
        emailVerified: Boolean(u.emailVerified),
        capabilities,
        ordersCount: userOrders.length,
        servicesCount: userServices.length,
        academyCount: userAcademy.length,
        isAffiliate: affStatus.status === 'APPROVED',
        createdAt: u.createdAt || new Date().toISOString(),
        updatedAt: u.updatedAt || new Date().toISOString(),
      };
    });

    if (options?.search) {
      const q = options.search.toLowerCase();
      enriched = enriched.filter(
        (u) =>
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.userId.toLowerCase().includes(q)
      );
    }

    if (options?.status && options.status !== 'ALL') {
      enriched = enriched.filter((u) => u.accountStatus === options.status);
    }

    if (options?.role && options.role !== 'ALL') {
      enriched = enriched.filter((u) => u.role === options.role);
    }

    const now = Date.now();
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);
    const weekStart = now - 7 * 24 * 60 * 60 * 1000;
    const monthStart = now - 30 * 24 * 60 * 60 * 1000;

    const stats = {
      total: rawUsers.length,
      verified: rawUsers.filter((u) => Boolean(u.emailVerified)).length,
      pendingVerification: rawUsers.filter((u) => !u.emailVerified).length,
      active: rawUsers.filter((u) => (u.accountStatus || 'ACTIVE') === 'ACTIVE').length,
      restricted: rawUsers.filter((u) => u.accountStatus === 'RESTRICTED').length,
      suspended: rawUsers.filter((u) => u.accountStatus === 'SUSPENDED').length,
      underReview: rawUsers.filter((u) => u.accountStatus === 'UNDER_REVIEW').length,
      newToday: rawUsers.filter((u) => Boolean(u.createdAt && new Date(u.createdAt).getTime() >= todayStart.getTime())).length,
      newThisWeek: rawUsers.filter((u) => Boolean(u.createdAt && new Date(u.createdAt).getTime() >= weekStart)).length,
      newThisMonth: rawUsers.filter((u) => Boolean(u.createdAt && new Date(u.createdAt).getTime() >= monthStart)).length,
    };

    const total = enriched.length;
    const offset = options?.offset || 0;
    const max = options?.limit || 50;
    const paginated = enriched.slice(offset, offset + max);

    return { users: paginated, total, stats };
  }

  /**
   * Update user status (RESTRICTED, SUSPENDED, ACTIVE, UNDER_REVIEW).
   */
  async updateUserStatus(params: {
    targetUserId: string;
    newStatus: AccountStatus;
    reason: string;
    actorId: string;
    actorEmail: string;
    actorRole: ManagementRole | string;
  }): Promise<{ success: boolean; user?: UserProfile; error?: string }> {
    if (!hasManagementPermission(params.actorRole as ManagementRole, 'USERS_MANAGE_STATUS')) {
      throw new Error('Forbidden: Insufficient permissions to modify user account status.');
    }

    const userDocRef = doc(db, 'users', params.targetUserId);
    const snap = await getDoc(userDocRef);
    if (!snap.exists()) {
      return { success: false, error: 'Target user record not found.' };
    }

    const existing = snap.data() as UserProfile;
    const previousStatus = existing.accountStatus || 'ACTIVE';

    const now = new Date().toISOString();
    const updated: UserProfile = {
      ...existing,
      accountStatus: params.newStatus,
      updatedAt: now,
    };

    await updateDoc(userDocRef, {
      accountStatus: params.newStatus,
      updatedAt: now,
    });

    // Record audit log
    await this.recordAuditLog({
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: 'USER_STATUS_CHANGE',
      targetType: 'USER',
      targetId: params.targetUserId,
      previousState: { accountStatus: previousStatus },
      newState: { accountStatus: params.newStatus },
      reason: params.reason,
    });

    // Dispatch notification to user
    notificationService.dispatch({
      recipientUserId: params.targetUserId,
      type: 'ACCOUNT_STATUS_CHANGED',
      category: 'SECURITY',
      title: 'Account Status Updated',
      message: `Your Nexovira account standing has been updated to ${params.newStatus}.${params.reason ? ` Reason: ${params.reason}` : ''}`,
      relatedEntityType: 'USER',
      relatedEntityId: params.targetUserId,
      actionUrl: '/account',
      priority: params.newStatus === 'ACTIVE' ? 'NORMAL' : 'CRITICAL',
      channels: ['IN_APP', 'EMAIL'],
      isTransactional: true,
      idempotencyKey: `usr_stat_${params.targetUserId}_${Date.now()}`,
    }).catch(() => {});

    return { success: true, user: updated };
  }

  /**
   * Update user role (with rigorous privilege-escalation prevention).
   */
  async updateUserRole(params: {
    targetUserId: string;
    newRole: UserRole;
    reason: string;
    actorId: string;
    actorEmail: string;
    actorRole: ManagementRole | string;
  }): Promise<{ success: boolean; user?: UserProfile; error?: string }> {
    if (!hasManagementPermission(params.actorRole as ManagementRole, 'USERS_MANAGE_ROLE')) {
      throw new Error('Forbidden: Only authorized administrators can modify system roles.');
    }

    // Protection: User cannot elevate their own role
    if (params.actorId === params.targetUserId) {
      throw new Error('Forbidden: Self-elevation of permissions is strictly prohibited.');
    }

    // Protection: Only SUPER_ADMIN can grant SUPER_ADMIN or ADMIN
    if (['SUPER_ADMIN', 'ADMIN'].includes(params.newRole) && params.actorRole !== 'SUPER_ADMIN') {
      throw new Error('Forbidden: Only a SUPER_ADMIN can assign ADMIN or SUPER_ADMIN roles.');
    }

    const userDocRef = doc(db, 'users', params.targetUserId);
    const snap = await getDoc(userDocRef);
    if (!snap.exists()) {
      return { success: false, error: 'Target user record not found.' };
    }

    const existing = snap.data() as UserProfile;
    const previousRole = existing.role;

    const now = new Date().toISOString();
    const updated: UserProfile = {
      ...existing,
      role: params.newRole,
      updatedAt: now,
    };

    await updateDoc(userDocRef, {
      role: params.newRole,
      updatedAt: now,
    });

    // Update /admins collection if role is management
    const adminDocRef = doc(db, 'admins', params.targetUserId);
    if (isManagementRole(params.newRole)) {
      await setDoc(adminDocRef, {
        userId: params.targetUserId,
        role: params.newRole,
        updatedAt: now,
      }, { merge: true });
    } else {
      try {
        await deleteDoc(adminDocRef);
      } catch {
        // Ignore if not present
      }
    }

    // Record audit log
    await this.recordAuditLog({
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: 'USER_ROLE_CHANGE',
      targetType: 'USER',
      targetId: params.targetUserId,
      previousState: { role: previousRole },
      newState: { role: params.newRole },
      reason: params.reason,
    });

    return { success: true, user: updated };
  }

  /**
   * Look up user profile by verified email.
   */
  async getUserByEmail(email: string): Promise<UserProfile | null> {
    if (!email || !email.trim()) return null;
    const cleanEmail = email.trim().toLowerCase();

    // Query Firestore users collection for matching email
    const usersRef = collection(db, 'users');
    const q = query(usersRef, where('email', '==', cleanEmail));
    const snap = await getDocs(q);

    if (!snap.empty) {
      const docSnap = snap.docs[0];
      const data = docSnap.data() as UserProfile;
      return {
        ...data,
        userId: docSnap.id,
      };
    }

    return null;
  }

  /**
   * Secure administrator user role correction tool by verified UID.
   * Only allows assigning approved non-administrator ecosystem roles:
   * CUSTOMER, AFFILIATE, SELLER, EXPERT.
   */
  async correctUserRole(params: {
    targetUserId: string;
    newRole: 'CUSTOMER' | 'AFFILIATE' | 'SELLER' | 'EXPERT';
    reason: string;
    actorId: string;
    actorEmail: string;
    actorRole: ManagementRole | string;
  }): Promise<{ success: boolean; user?: UserProfile; previousRole?: UserRole; error?: string }> {
    if (!hasManagementPermission(params.actorRole as ManagementRole, 'USERS_MANAGE_ROLE')) {
      throw new Error('Forbidden: Only authorized administrators can correct user roles.');
    }

    // Protection: User cannot change their own role
    if (params.actorId === params.targetUserId) {
      throw new Error('Forbidden: Self-role modification is strictly prohibited.');
    }

    // Protection: Explicitly forbid assigning administrator roles through this ordinary role tool
    const allowedRoles = ['CUSTOMER', 'AFFILIATE', 'SELLER', 'EXPERT'];
    if (!allowedRoles.includes(params.newRole)) {
      throw new Error(`Forbidden: Role "${params.newRole}" is not permitted for standard role correction. Only CUSTOMER, AFFILIATE, SELLER, and EXPERT are permitted.`);
    }

    const userDocRef = doc(db, 'users', params.targetUserId);
    const snap = await getDoc(userDocRef);
    if (!snap.exists()) {
      return { success: false, error: 'Target user record not found in authoritative Firestore database.' };
    }

    const existing = snap.data() as UserProfile;
    const previousRole = existing.role;

    // Protection: Prevent demoting existing SUPER_ADMIN or ADMIN accounts through ordinary role correction tool
    if (['SUPER_ADMIN', 'ADMIN'].includes(previousRole) && params.actorRole !== 'SUPER_ADMIN') {
      throw new Error('Forbidden: Cannot modify an administrative account without SUPER_ADMIN authorization.');
    }

    const now = new Date().toISOString();
    const updated: UserProfile = {
      ...existing,
      role: params.newRole,
      pendingRole: null,
      updatedAt: now,
    };

    // Update user document
    await updateDoc(userDocRef, {
      role: params.newRole,
      pendingRole: null,
      updatedAt: now,
    });

    // Remove from admins registry if previous role was administrative
    const adminDocRef = doc(db, 'admins', params.targetUserId);
    try {
      await deleteDoc(adminDocRef);
    } catch {
      // Ignore if not in admins collection
    }

    // Record authoritative audit log with full metadata
    await this.recordAuditLog({
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: 'ADMIN_ROLE_CORRECTION_BY_EMAIL',
      targetType: 'USER',
      targetId: params.targetUserId,
      previousState: { role: previousRole, email: existing.email },
      newState: { role: params.newRole },
      reason: params.reason || 'Administrator email-based role correction',
      metadata: {
        targetUserEmail: existing.email,
        targetUserId: params.targetUserId,
        executedVia: 'ROLE_CORRECTION_TOOL',
        timestamp: now,
      },
    });

    return { success: true, user: updated, previousRole };
  }

  /**
   * Retrieves management team members list.
   */
  async getTeamMembers(): Promise<UserProfile[]> {
    const allUsers = await this.getAllUsers();
    return allUsers.filter((u) => isManagementRole(u.role));
  }

  /**
   * Retrieves pending or all role applications from Firestore.
   */
  async getRoleApplications(statusFilter?: string): Promise<any[]> {
    const list: any[] = [];
    try {
      const snap = await getDocs(collection(db, 'roleApplications')).catch(() => null);
      if (snap && snap.docs) {
        snap.forEach((d) => {
          const item = d.data();
          if (!statusFilter || statusFilter === 'ALL' || item.status === statusFilter) {
            list.push({ ...item, applicationId: d.id });
          }
        });
      }
    } catch (err) {
      console.warn('getRoleApplications fetch error:', err);
    }
    return list;
  }

  /**
   * Reviews a role application (APPROVE or REJECT) and synchronizes user role.
   */
  async reviewRoleApplication(params: {
    applicationId: string;
    status: 'APPROVED' | 'REJECTED';
    reviewNotes?: string;
    actorId: string;
    actorEmail: string;
    actorRole: string;
  }): Promise<{ success: boolean; message: string; error?: string }> {
    try {
      const appRef = doc(db, 'roleApplications', params.applicationId);
      const appSnap = await getDoc(appRef);
      if (!appSnap.exists()) {
        return { success: false, message: 'Role application record not found.', error: 'Role application record not found.' };
      }

      const appData = appSnap.data();
      const targetUserId = appData.userId;
      const targetRole = appData.targetRole as UserRole;
      const now = new Date().toISOString();

      await updateDoc(appRef, {
        status: params.status,
        reviewedBy: params.actorEmail,
        reviewedAt: now,
        reviewNotes: params.reviewNotes || '',
        updatedAt: now,
      });

      if (params.status === 'APPROVED') {
        const userRef = doc(db, 'users', targetUserId);
        await updateDoc(userRef, {
          role: targetRole,
          pendingRole: null,
          accountStatus: 'ACTIVE',
          updatedAt: now,
        });

        if (targetRole === 'EXPERT') {
          try {
            await updateDoc(doc(db, 'expertApplications', targetUserId), {
              status: 'APPROVED',
              updatedAt: now,
            });
          } catch {}
        } else if (targetRole === 'AFFILIATE') {
          try {
            await affiliateService.reviewApplication({
              applicationId: params.applicationId,
              status: 'APPROVED',
              reviewedBy: params.actorEmail,
              userRole: params.actorRole,
            });
          } catch {}
        }
      } else {
        const userRef = doc(db, 'users', targetUserId);
        await updateDoc(userRef, {
          pendingRole: null,
          updatedAt: now,
        });
      }

      await this.recordAuditLog({
        actorId: params.actorId,
        actorEmail: params.actorEmail,
        actorRole: params.actorRole,
        action: `ROLE_APPLICATION_${params.status}`,
        targetType: 'ROLE_APPLICATION',
        targetId: params.applicationId,
        previousState: { status: appData.status },
        newState: { status: params.status, targetRole },
        reason: params.reviewNotes || `Administrator ${params.status.toLowerCase()} role application.`,
      });

      return {
        success: true,
        message: `Role application ${params.status.toLowerCase()} successfully.`,
      };
    } catch (err: unknown) {
      console.error('Error reviewing role application:', err);
      return {
        success: false,
        message: 'Failed to process role application review.',
        error: err instanceof Error ? err.message : 'Failed to process role application review.',
      };
    }
  }
}

export const managementService = new ManagementService();
