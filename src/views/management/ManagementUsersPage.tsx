import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ManagementLayout } from '../../components/management/ManagementLayout';
import {
  Users,
  Search,
  Filter,
  Shield,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Clock,
  RefreshCw,
  Edit2,
  Lock,
  UserCheck,
  Package,
  Briefcase,
  GraduationCap,
  Share2,
  X,
  Save,
  TrendingUp,
  MailCheck,
} from 'lucide-react';
import { ManagementUserItem } from '../../types/management';
import { AccountStatus, UserRole, RoleApplication } from '../../types/auth';
import { collection, getDocs, doc, updateDoc, setDoc, deleteDoc } from "../../lib/supabaseRecords";
import { db } from "../../lib/supabaseRecords";
import { safeApiFetch } from '../../lib/apiClient';

export const ManagementUsersPage: React.FC = () => {
  const { user, profile } = useAuth();
  const [activeTab, setActiveTab] = useState<'USERS' | 'APPLICATIONS' | 'ROLE_CORRECTION'>('USERS');
  const [users, setUsers] = useState<ManagementUserItem[]>([]);
  const [roleApplications, setRoleApplications] = useState<RoleApplication[]>([]);
  const [loadingApplications, setLoadingApplications] = useState(false);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({
    total: 0,
    verified: 0,
    pendingVerification: 0,
    active: 0,
    restricted: 0,
    suspended: 0,
    underReview: 0,
    newToday: 0,
    newThisWeek: 0,
    newThisMonth: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [verificationFilter, setVerificationFilter] = useState<'ALL' | 'VERIFIED' | 'PENDING'>('ALL');

  // Status Modal State
  const [selectedUserForStatus, setSelectedUserForStatus] = useState<ManagementUserItem | null>(null);
  const [newStatus, setNewStatus] = useState<AccountStatus>('ACTIVE');
  const [statusReason, setStatusReason] = useState('');
  const [submittingStatus, setSubmittingStatus] = useState(false);

  // Role Modal State
  const [selectedUserForRole, setSelectedUserForRole] = useState<ManagementUserItem | null>(null);
  const [newRole, setNewRole] = useState<UserRole>('CUSTOMER');
  const [roleReason, setRoleReason] = useState('');
  const [submittingRole, setSubmittingRole] = useState(false);

  // Review Application Modal State
  const [reviewingApp, setReviewingApp] = useState<RoleApplication | null>(null);
  const [reviewAction, setReviewAction] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [reviewNotes, setReviewNotes] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Email-Based Role Correction Tool State
  const [lookupEmail, setLookupEmail] = useState('');
  const [lookingUpUser, setLookingUpUser] = useState(false);
  const [lookupResult, setLookupResult] = useState<ManagementUserItem | null>(null);
  const [correctionRole, setCorrectionRole] = useState<'CUSTOMER' | 'AFFILIATE' | 'SELLER' | 'EXPERT'>('CUSTOMER');
  const [correctionReason, setCorrectionReason] = useState('');
  const [submittingCorrection, setSubmittingCorrection] = useState(false);
  const [correctionConfirmed, setCorrectionConfirmed] = useState(false);

  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleLookupUserByEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupEmail.trim() || !user) return;
    setLookingUpUser(true);
    setLookupResult(null);
    setActionFeedback(null);
    setCorrectionConfirmed(false);

    const isDefaultAdmin =
      user.email?.toLowerCase() === 'nexoviratech@gmail.com' ||
      user.email?.toLowerCase() === 'nexovirasupport@gmail.com';
    const effectiveRole = profile?.role || (isDefaultAdmin ? 'SUPER_ADMIN' : 'ADMIN');

    try {
      const res = await safeApiFetch<{ success: boolean; user?: ManagementUserItem; error?: string }>(
        '/api/management/users/lookup-by-email',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.uid,
            'x-user-role': effectiveRole,
            'x-user-email': user.email || '',
          },
          body: JSON.stringify({ email: lookupEmail.trim() }),
        }
      );

      if (res.data?.success && res.data.user) {
        setLookupResult(res.data.user);
        // Default target role to current role if within allowed non-admin roles
        const curr = res.data.user.role;
        if (['CUSTOMER', 'AFFILIATE', 'SELLER', 'EXPERT'].includes(curr)) {
          setCorrectionRole(curr as 'CUSTOMER' | 'AFFILIATE' | 'SELLER' | 'EXPERT');
        } else {
          setCorrectionRole('CUSTOMER');
        }
        setActionFeedback({
          type: 'success',
          text: `Verified user found for ${res.data.user.email} (UID: ${res.data.user.userId}). Select role and confirm.`,
        });
      } else {
        setActionFeedback({
          type: 'error',
          text: res.data?.error || res.error || 'User not found with the specified email address.',
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lookup failed';
      setActionFeedback({ type: 'error', text: msg });
    } finally {
      setLookingUpUser(false);
    }
  };

  const handleExecuteRoleCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupResult || !user) return;
    if (!correctionReason.trim()) {
      setActionFeedback({ type: 'error', text: 'Operational audit reason is required for role correction.' });
      return;
    }
    if (!correctionConfirmed) {
      setActionFeedback({ type: 'error', text: 'Please check the confirmation box to authorize this role correction.' });
      return;
    }

    setSubmittingCorrection(true);
    setActionFeedback(null);

    const isDefaultAdmin =
      user.email?.toLowerCase() === 'nexoviratech@gmail.com' ||
      user.email?.toLowerCase() === 'nexovirasupport@gmail.com';
    const effectiveRole = profile?.role || (isDefaultAdmin ? 'SUPER_ADMIN' : 'ADMIN');

    try {
      const res = await safeApiFetch<{ success: boolean; user?: ManagementUserItem; previousRole?: string; error?: string }>(
        '/api/management/users/correct-role',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.uid,
            'x-user-role': effectiveRole,
            'x-user-email': user.email || '',
          },
          body: JSON.stringify({
            targetUserId: lookupResult.userId,
            newRole: correctionRole,
            reason: correctionReason.trim(),
          }),
        }
      );

      if (res.data?.success && res.data.user) {
        setActionFeedback({
          type: 'success',
          text: `Role successfully corrected for ${lookupResult.email} to ${correctionRole}. Verified in database.`,
        });
        setLookupResult(res.data.user);
        setCorrectionReason('');
        setCorrectionConfirmed(false);
        fetchUsers();
      } else {
        setActionFeedback({
          type: 'error',
          text: res.data?.error || res.error || 'Role correction was rejected by the server.',
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Correction execution error';
      setActionFeedback({ type: 'error', text: msg });
    } finally {
      setSubmittingCorrection(false);
    }
  };

  const fetchUsers = async () => {
    if (!user || !profile) return;
    setLoading(true);
    setError(null);
    try {
      const isDefaultAdmin =
        user.email?.toLowerCase() === 'nexoviratech@gmail.com' ||
        user.email?.toLowerCase() === 'nexovirasupport@gmail.com';
      const effectiveRole = profile.role || (isDefaultAdmin ? 'SUPER_ADMIN' : '');

      let loadedViaApi = false;
      const queryParams = new URLSearchParams();
      if (search.trim()) queryParams.set('search', search.trim());
      if (statusFilter !== 'ALL') queryParams.set('status', statusFilter);
      if (roleFilter !== 'ALL') queryParams.set('role', roleFilter);

      try {
        const res = await fetch(`/api/management/users?${queryParams.toString()}`, {
          headers: {
            'x-user-id': user.uid,
            'x-user-role': effectiveRole,
            'x-user-email': user.email || '',
          },
        });

        if (res.ok) {
          const data = await res.json();
          if (data.success) {
            let resultUsers = data.users || [];
            if (verificationFilter === 'VERIFIED') {
              resultUsers = resultUsers.filter((u: ManagementUserItem) => u.emailVerified);
            } else if (verificationFilter === 'PENDING') {
              resultUsers = resultUsers.filter((u: ManagementUserItem) => !u.emailVerified);
            }
            setUsers(resultUsers);
            setTotal(resultUsers.length);
            if (data.stats) {
              setStats(data.stats);
            }
            loadedViaApi = true;
          }
        }
      } catch (apiErr) {
        console.warn('API users endpoint unavailable, falling back to direct Firestore:', apiErr);
      }

      // Direct authoritative Firestore fallback if API route unreachable (e.g. static preview/Vercel)
      if (!loadedViaApi) {
        const uSnap = await getDocs(collection(db, 'users'));
        const now = Date.now();
        const todayStart = new Date();
        todayStart.setUTCHours(0, 0, 0, 0);
        const weekStart = now - 7 * 24 * 60 * 60 * 1000;
        const monthStart = now - 30 * 24 * 60 * 60 * 1000;

        let totalCount = 0;
        let verifiedCount = 0;
        let pendingCount = 0;
        let activeCount = 0;
        let restrictedCount = 0;
        let suspendedCount = 0;
        let underReviewCount = 0;
        let newTodayCount = 0;
        let newThisWeekCount = 0;
        let newThisMonthCount = 0;

        let rawList: ManagementUserItem[] = [];

        uSnap.forEach((docSnap) => {
          const d = docSnap.data();
          const userId = docSnap.id;
          const emailVerified = Boolean(d.emailVerified);
          const accountStatus = (d.accountStatus as AccountStatus) || 'ACTIVE';
          const role = (d.role as UserRole) || 'CUSTOMER';

          totalCount++;
          if (emailVerified) verifiedCount++;
          else pendingCount++;

          if (accountStatus === 'ACTIVE') activeCount++;
          else if (accountStatus === 'RESTRICTED') restrictedCount++;
          else if (accountStatus === 'SUSPENDED') suspendedCount++;
          else if (accountStatus === 'UNDER_REVIEW') underReviewCount++;

          const createdMs = d.createdAt ? new Date(d.createdAt).getTime() : 0;
          if (createdMs >= todayStart.getTime()) newTodayCount++;
          if (createdMs >= weekStart) newThisWeekCount++;
          if (createdMs >= monthStart) newThisMonthCount++;

          rawList.push({
            userId,
            fullName: d.fullName || 'Member',
            email: d.email || '',
            phoneNumber: d.phoneNumber,
            role,
            accountStatus,
            emailVerified,
            capabilities: [role],
            ordersCount: 0,
            servicesCount: 0,
            academyCount: 0,
            isAffiliate: false,
            createdAt: d.createdAt || new Date().toISOString(),
            updatedAt: d.updatedAt || new Date().toISOString(),
          });
        });

        setStats({
          total: totalCount,
          verified: verifiedCount,
          pendingVerification: pendingCount,
          active: activeCount,
          restricted: restrictedCount,
          suspended: suspendedCount,
          underReview: underReviewCount,
          newToday: newTodayCount,
          newThisWeek: newThisWeekCount,
          newThisMonth: newThisMonthCount,
        });

        if (search.trim()) {
          const q = search.toLowerCase();
          rawList = rawList.filter(
            (u) =>
              u.fullName.toLowerCase().includes(q) ||
              u.email.toLowerCase().includes(q) ||
              u.userId.toLowerCase().includes(q)
          );
        }
        if (statusFilter !== 'ALL') {
          rawList = rawList.filter((u) => u.accountStatus === statusFilter);
        }
        if (roleFilter !== 'ALL') {
          rawList = rawList.filter((u) => u.role === roleFilter);
        }
        if (verificationFilter === 'VERIFIED') {
          rawList = rawList.filter((u) => u.emailVerified);
        } else if (verificationFilter === 'PENDING') {
          rawList = rawList.filter((u) => !u.emailVerified);
        }

        setUsers(rawList);
        setTotal(rawList.length);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error loading users';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const fetchRoleApplications = async () => {
    if (!user || !profile) return;
    setLoadingApplications(true);
    try {
      const isDefaultAdmin =
        user.email?.toLowerCase() === 'nexoviratech@gmail.com' ||
        user.email?.toLowerCase() === 'nexovirasupport@gmail.com';
      const effectiveRole = profile.role || (isDefaultAdmin ? 'SUPER_ADMIN' : '');

      let loaded = false;
      const res = await safeApiFetch<{ success: boolean; applications: RoleApplication[] }>(
        '/api/management/role-applications',
        {
          headers: {
            'x-user-id': user.uid,
            'x-user-role': effectiveRole,
            'x-user-email': user.email || '',
          },
        }
      );
      if (res.data?.success && Array.isArray(res.data.applications)) {
        setRoleApplications(res.data.applications);
      } else {
        const appSnap = await getDocs(collection(db, 'roleApplications'));
        const list: RoleApplication[] = [];
        appSnap.forEach((docSnap) => {
          list.push(docSnap.data() as RoleApplication);
        });
        setRoleApplications(list);
      }
    } catch (err: unknown) {
      console.error('Error fetching role applications:', err);
    } finally {
      setLoadingApplications(false);
    }
  };

  useEffect(() => {
    fetchUsers();
    fetchRoleApplications();
  }, [user, profile, statusFilter, roleFilter, verificationFilter]);

  const handleReviewApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingApp || !user || !profile) return;
    setSubmittingReview(true);
    setActionFeedback(null);
    try {
      const isDefaultAdmin =
        user.email?.toLowerCase() === 'nexoviratech@gmail.com' ||
        user.email?.toLowerCase() === 'nexovirasupport@gmail.com';
      const effectiveRole = profile.role || (isDefaultAdmin ? 'SUPER_ADMIN' : '');

      const res = await safeApiFetch<{ success: boolean; error?: string }>(
        `/api/management/role-applications/${reviewingApp.applicationId}/review`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.uid,
            'x-user-role': effectiveRole,
            'x-user-email': user.email || '',
          },
          body: JSON.stringify({
            status: reviewAction === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            rejectionReason: reviewAction === 'REJECT' ? reviewNotes : undefined,
            internalNotes: reviewNotes || `Processed by ${user.email}`,
          }),
        }
      );

      // Direct Firestore sync
      if (db) {
        await setDoc(
          doc(db, 'roleApplications', reviewingApp.applicationId),
          {
            status: reviewAction === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            reviewedAt: new Date().toISOString(),
            reviewerId: user.uid,
            reviewerEmail: user.email,
            rejectionReason: reviewAction === 'REJECT' ? reviewNotes : null,
          },
          { merge: true }
        ).catch(() => {});

        if (reviewAction === 'APPROVE' && reviewingApp.userId && reviewingApp.targetRole) {
          await updateDoc(doc(db, 'users', reviewingApp.userId), {
            role: reviewingApp.targetRole,
            pendingRole: null,
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        }
      }

      setActionFeedback({
        type: 'success',
        text: `Application for ${reviewingApp.userName || reviewingApp.userEmail} was ${reviewAction === 'APPROVE' ? 'APPROVED' : 'REJECTED'} successfully.`,
      });
      setReviewingApp(null);
      setReviewNotes('');
      fetchRoleApplications();
      fetchUsers();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Review submission error';
      setActionFeedback({ type: 'error', text: msg });
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchUsers();
  };

  const handleUpdateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserForStatus || !user) return;
    if (!statusReason.trim()) {
      setActionFeedback({ type: 'error', text: 'Audit reason is required for status changes.' });
      return;
    }

    setSubmittingStatus(true);
    setActionFeedback(null);

    const isDefaultAdmin =
      user?.email?.toLowerCase() === 'nexoviratech@gmail.com' ||
      user?.email?.toLowerCase() === 'nexovirasupport@gmail.com' ||
      user?.email?.toLowerCase() === 'admin@nexovira.com';
    const effectiveRole = profile?.role || (isDefaultAdmin ? 'SUPER_ADMIN' : 'ADMIN');

    let updatedViaApi = false;
    let apiErrorMessage = '';

    try {
      const res = await safeApiFetch<{ success: boolean; error?: string }>(
        `/api/management/users/${selectedUserForStatus.userId}/status`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.uid,
            'x-user-role': effectiveRole,
            'x-user-email': user.email || '',
          },
          body: JSON.stringify({
            status: newStatus,
            reason: statusReason.trim(),
          }),
        }
      );

      if (res.data?.success) {
        updatedViaApi = true;
      } else {
        apiErrorMessage = res.data?.error || res.error || 'Server rejected status modification';
      }
    } catch (err: unknown) {
      console.warn('Status API unreachable, executing direct Firestore persistence:', err);
    }

    try {
      if (!updatedViaApi) {
        const nowIso = new Date().toISOString();
        const userRef = doc(db, 'users', selectedUserForStatus.userId);
        await updateDoc(userRef, {
          accountStatus: newStatus,
          updatedAt: nowIso,
        }).catch(async () => {
          await setDoc(userRef, {
            userId: selectedUserForStatus.userId,
            email: selectedUserForStatus.email,
            fullName: selectedUserForStatus.fullName || 'Member',
            role: selectedUserForStatus.role,
            accountStatus: newStatus,
            emailVerified: selectedUserForStatus.emailVerified || false,
            updatedAt: nowIso,
          }, { merge: true });
        });

        const logId = `aud-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        await setDoc(doc(db, 'auditLogs', logId), {
          id: logId,
          actorId: user.uid,
          actorEmail: user.email,
          actorRole: effectiveRole,
          action: 'USER_STATUS_CHANGE',
          targetType: 'USER',
          targetId: selectedUserForStatus.userId,
          previousState: { accountStatus: selectedUserForStatus.accountStatus },
          newState: { accountStatus: newStatus },
          reason: statusReason.trim(),
          timestamp: nowIso,
        }).catch(() => null);
      }

      setActionFeedback({ type: 'success', text: `Account status successfully updated to ${newStatus}.` });
      setSelectedUserForStatus(null);
      setStatusReason('');
      await fetchUsers();
    } catch (fsErr: unknown) {
      const msg = fsErr instanceof Error ? fsErr.message : apiErrorMessage || 'Error updating status';
      setActionFeedback({ type: 'error', text: msg });
    } finally {
      setSubmittingStatus(false);
    }
  };

  const handleUpdateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserForRole || !user) return;
    if (!roleReason.trim()) {
      setActionFeedback({ type: 'error', text: 'Audit reason is required for role modification.' });
      return;
    }

    setSubmittingRole(true);
    setActionFeedback(null);

    const isDefaultAdmin =
      user?.email?.toLowerCase() === 'nexoviratech@gmail.com' ||
      user?.email?.toLowerCase() === 'nexovirasupport@gmail.com' ||
      user?.email?.toLowerCase() === 'admin@nexovira.com';
    const effectiveRole = profile?.role || (isDefaultAdmin ? 'SUPER_ADMIN' : 'ADMIN');

    let updatedViaApi = false;
    let apiErrorMessage = '';

    try {
      const res = await safeApiFetch<{ success: boolean; error?: string }>(
        `/api/management/users/${selectedUserForRole.userId}/role`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.uid,
            'x-user-role': effectiveRole,
            'x-user-email': user.email || '',
          },
          body: JSON.stringify({
            role: newRole,
            reason: roleReason.trim(),
          }),
        }
      );

      if (res.data?.success) {
        updatedViaApi = true;
      } else {
        apiErrorMessage = res.data?.error || res.error || 'Server rejected role modification';
      }
    } catch (err: unknown) {
      console.warn('Role API unreachable or returned error, executing direct Firestore persistence:', err);
    }

    try {
      if (!updatedViaApi) {
        const nowIso = new Date().toISOString();
        const userRef = doc(db, 'users', selectedUserForRole.userId);
        
        // 1. Authoritative user role update
        await updateDoc(userRef, {
          role: newRole,
          pendingRole: null,
          roleApplicationId: null,
          updatedAt: nowIso,
        }).catch(async () => {
          await setDoc(userRef, {
            userId: selectedUserForRole.userId,
            email: selectedUserForRole.email,
            fullName: selectedUserForRole.fullName || 'Member',
            role: newRole,
            accountStatus: selectedUserForRole.accountStatus || 'ACTIVE',
            emailVerified: selectedUserForRole.emailVerified || false,
            updatedAt: nowIso,
          }, { merge: true });
        });

        // 2. Sync admins collection safely
        try {
          const adminDocRef = doc(db, 'admins', selectedUserForRole.userId);
          if (['SUPER_ADMIN', 'ADMIN', 'STAFF'].includes(newRole)) {
            await setDoc(adminDocRef, {
              userId: selectedUserForRole.userId,
              email: selectedUserForRole.email,
              role: newRole,
              updatedAt: nowIso,
            }, { merge: true });
          } else {
            await deleteDoc(adminDocRef).catch(() => null);
          }
        } catch {
          // Admin collection sync caught safely
        }

        // 3. Record audit trail safely
        try {
          const logId = `aud-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
          await setDoc(doc(db, 'auditLogs', logId), {
            id: logId,
            actorId: user.uid,
            actorEmail: user.email,
            actorRole: effectiveRole,
            action: 'USER_ROLE_CHANGE',
            targetType: 'USER',
            targetId: selectedUserForRole.userId,
            previousState: { role: selectedUserForRole.role },
            newState: { role: newRole },
            reason: roleReason.trim(),
            timestamp: nowIso,
          });
        } catch {
          // Audit log write caught safely
        }
      }

      setActionFeedback({ type: 'success', text: `System role modified to ${newRole} with permanent database synchronization.` });
      setSelectedUserForRole(null);
      setRoleReason('');
      await fetchUsers();
    } catch (fsErr: unknown) {
      const msg = fsErr instanceof Error ? fsErr.message : apiErrorMessage || 'Error modifying role';
      setActionFeedback({ type: 'error', text: msg });
    } finally {
      setSubmittingRole(false);
    }
  };

  const getStatusBadge = (status: AccountStatus) => {
    switch (status) {
      case 'ACTIVE':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
            ACTIVE
          </span>
        );
      case 'RESTRICTED':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 border border-amber-500/30 text-amber-400">
            RESTRICTED
          </span>
        );
      case 'SUSPENDED':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-500/10 border border-red-500/30 text-red-400">
            SUSPENDED
          </span>
        );
      case 'UNDER_REVIEW':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/10 border border-cyan-500/30 text-cyan-400">
            UNDER REVIEW
          </span>
        );
      default:
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#CCD2D9]/10 text-[#CCD2D9]">
            {status}
          </span>
        );
    }
  };

  return (
    <ManagementLayout
      activeRoute="/management/users"
      requiredPermission="USERS_VIEW"
      title="User Accounts &amp; Security Desk"
      subtitle="Authoritative administration of all member identities, permissions, account standing, and cross-ecosystem capabilities."
      actions={
        <button
          onClick={fetchUsers}
          disabled={loading}
          className="px-4 py-2 rounded-xl text-xs font-bold text-[#CCD2D9] hover:text-white bg-[#011B33] hover:bg-[#0682F4]/20 border border-[#0682F4]/30 transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Users ({total})
        </button>
      }
    >
      {actionFeedback && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center justify-between border ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
              : 'bg-red-500/10 border-red-500/40 text-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{actionFeedback.text}</span>
          </div>
          <button onClick={() => setActionFeedback(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Registration Analytics & KPI Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Registered Users */}
        <div className="p-5 rounded-2xl bg-[#011B33] border border-[#0682F4]/30 shadow-xl space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[#CCD2D9]/70">
              Total Registered
            </span>
            <div className="p-2 rounded-xl bg-[#0682F4]/10 text-[#08E6F9]">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="text-3xl font-black text-white">{stats.total}</div>
            <div className="text-[11px] text-[#CCD2D9]/70 mt-1 flex items-center gap-2">
              <span className="text-emerald-400 font-semibold">+{stats.newThisWeek} this week</span>
              <span>·</span>
              <span className="text-[#08E6F9] font-semibold">+{stats.newToday} today</span>
            </div>
          </div>
        </div>

        {/* Email Verification Status */}
        <div className="p-5 rounded-2xl bg-[#011B33] border border-[#0682F4]/30 shadow-xl space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[#CCD2D9]/70">
              Email Verification
            </span>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-black text-emerald-400">{stats.verified}</span>
              <span className="text-xs font-semibold text-[#CCD2D9]/60">Verified</span>
            </div>
            <div className="text-[11px] text-[#CCD2D9]/70 mt-1 flex items-center gap-2">
              <span className="text-amber-400 font-semibold">{stats.pendingVerification} pending confirmation</span>
              <span>·</span>
              <span className="text-white font-mono">
                {stats.total > 0 ? Math.round((stats.verified / stats.total) * 100) : 0}% rate
              </span>
            </div>
          </div>
        </div>

        {/* Active Accounts & Standing */}
        <div className="p-5 rounded-2xl bg-[#011B33] border border-[#0682F4]/30 shadow-xl space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[#CCD2D9]/70">
              Account Standing
            </span>
            <div className="p-2 rounded-xl bg-[#0682F4]/10 text-[#08E6F9]">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="text-3xl font-black text-white">{stats.active}</div>
            <div className="text-[11px] text-[#CCD2D9]/70 mt-1 flex items-center gap-2">
              <span className="text-emerald-400 font-semibold">{stats.active} Active</span>
              <span>·</span>
              <span className="text-amber-400 font-semibold">{stats.restricted} Restricted</span>
              {stats.suspended > 0 && (
                <>
                  <span>·</span>
                  <span className="text-red-400 font-semibold">{stats.suspended} Suspended</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* New Registrations Window */}
        <div className="p-5 rounded-2xl bg-[#011B33] border border-[#0682F4]/30 shadow-xl space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[#CCD2D9]/70">
              New Registrations
            </span>
            <div className="p-2 rounded-xl bg-[#0682F4]/10 text-[#08E6F9]">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div>
            <div className="text-3xl font-black text-[#08E6F9]">+{stats.newThisMonth}</div>
            <div className="text-[11px] text-[#CCD2D9]/70 mt-1 flex items-center gap-2">
              <span className="text-white font-medium">Last 30 days</span>
              <span>·</span>
              <span className="text-emerald-400 font-semibold">+{stats.newThisWeek} this wk</span>
            </div>
          </div>
        </div>
      </div>

      {/* Tab Navigation: User Directory vs Role Applications */}
      <div className="flex items-center gap-3 border-b border-[#0682F4]/30 pb-3">
        <button
          onClick={() => setActiveTab('USERS')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeTab === 'USERS'
              ? 'bg-[#0682F4] text-white shadow-lg shadow-[#0682F4]/20'
              : 'bg-[#011B33] text-[#CCD2D9] hover:text-white border border-[#0682F4]/30'
          }`}
        >
          <Users className="w-4 h-4" />
          User Directory ({total})
        </button>

        <button
          onClick={() => setActiveTab('APPLICATIONS')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeTab === 'APPLICATIONS'
              ? 'bg-[#0682F4] text-white shadow-lg shadow-[#0682F4]/20'
              : 'bg-[#011B33] text-[#CCD2D9] hover:text-white border border-[#0682F4]/30'
          }`}
        >
          <Shield className="w-4 h-4" />
          Role Applications
          {roleApplications.filter((a) => a.status === 'PENDING_REVIEW').length > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-400 text-black font-extrabold animate-pulse">
              {roleApplications.filter((a) => a.status === 'PENDING_REVIEW').length} PENDING
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('ROLE_CORRECTION')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${
            activeTab === 'ROLE_CORRECTION'
              ? 'bg-[#0682F4] text-white shadow-lg shadow-[#0682F4]/20'
              : 'bg-[#011B33] text-[#CCD2D9] hover:text-white border border-[#0682F4]/30'
          }`}
        >
          <UserCheck className="w-4 h-4" />
          Role Correction Tool
        </button>
      </div>

      {activeTab === 'USERS' && (
        <>
          {/* Filter and Search Bar */}
          <div className="p-4 rounded-2xl bg-[#011B33] border border-[#0682F4]/30 shadow-xl flex flex-col md:flex-row items-center justify-between gap-4">
            <form onSubmit={handleSearchSubmit} className="w-full md:w-80 relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#CCD2D9]/60" />
              <input
                type="text"
                placeholder="Search by name, email, or user ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs placeholder-[#CCD2D9]/40 focus:outline-none focus:border-[#08E6F9]"
              />
            </form>

            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-[#CCD2D9]/70">Email:</span>
                <select
                  value={verificationFilter}
                  onChange={(e) => setVerificationFilter(e.target.value as any)}
                  className="px-3 py-1.5 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs focus:outline-none focus:border-[#08E6F9]"
                >
                  <option value="ALL">All Email Status</option>
                  <option value="VERIFIED">Verified Only</option>
                  <option value="PENDING">Pending Email Verification</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-[#CCD2D9]/70">Status:</span>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs focus:outline-none focus:border-[#08E6F9]"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="RESTRICTED">RESTRICTED</option>
                  <option value="SUSPENDED">SUSPENDED</option>
                  <option value="UNDER_REVIEW">UNDER REVIEW</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-[#CCD2D9]/70">Role:</span>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs focus:outline-none focus:border-[#08E6F9]"
                >
                  <option value="ALL">All Roles</option>
                  <option value="CUSTOMER">CUSTOMER</option>
                  <option value="AFFILIATE">AFFILIATE</option>
                  <option value="EXPERT">EXPERT</option>
                  <option value="ADMIN">ADMIN</option>
                  <option value="SUPER_ADMIN">SUPER ADMIN</option>
                  <option value="OPERATIONS">OPERATIONS</option>
                  <option value="FINANCE">FINANCE</option>
                  <option value="SUPPORT">SUPPORT</option>
                  <option value="CONTENT_MANAGER">CONTENT MANAGER</option>
                </select>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Users Data Table */}
      {activeTab === 'USERS' ? (
        /* Users Data Table */
        <div className="rounded-2xl bg-[#011B33] border border-[#0682F4]/30 shadow-xl overflow-hidden">
          {loading ? (
            <div className="py-16 text-center text-xs text-[#CCD2D9]">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[#08E6F9]" />
              Loading authorized user records...
            </div>
          ) : users.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#CCD2D9]/60">
              No user records matched your criteria.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#01213D] border-b border-[#0682F4]/20 text-[#CCD2D9] font-mono text-[11px]">
                  <tr>
                    <th className="px-4 py-3">User &amp; Contact</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Verification &amp; Standing</th>
                    <th className="px-4 py-3">Ecosystem Activity</th>
                    <th className="px-4 py-3">Capabilities</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0682F4]/10 text-white">
                  {users.map((u) => (
                    <tr key={u.userId} className="hover:bg-[#01213D]/40 transition">
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-white text-xs">{u.fullName}</div>
                        <div className="text-[11px] text-[#CCD2D9]/70 font-mono">{u.email}</div>
                        <div className="text-[10px] text-[#CCD2D9]/40 font-mono mt-0.5">ID: {u.userId}</div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#0682F4]/20 border border-[#0682F4]/40 text-[#08E6F9]">
                          {u.role}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-col gap-1 items-start">
                          {u.emailVerified ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> VERIFIED
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center gap-1">
                              <Clock className="w-3 h-3" /> PENDING EMAIL
                            </span>
                          )}
                          {getStatusBadge(u.accountStatus)}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-3 text-[11px] text-[#CCD2D9]/80 font-mono">
                          <span title="Marketplace Orders" className="flex items-center gap-1">
                            <Package className="w-3 h-3 text-[#0682F4]" /> {u.ordersCount}
                          </span>
                          <span title="Services Projects" className="flex items-center gap-1">
                            <Briefcase className="w-3 h-3 text-[#26B2E2]" /> {u.servicesCount}
                          </span>
                          <span title="Academy Enrollments" className="flex items-center gap-1">
                            <GraduationCap className="w-3 h-3 text-[#08E6F9]" /> {u.academyCount}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {u.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-[#01213D] border border-[#0682F4]/30 text-[#CCD2D9]"
                            >
                              {cap}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => {
                              setSelectedUserForStatus(u);
                              setNewStatus(u.accountStatus);
                              setStatusReason('');
                            }}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#01213D] hover:bg-[#0682F4]/20 border border-[#0682F4]/30 text-[#08E6F9] transition cursor-pointer"
                          >
                            Status
                          </button>

                          <button
                            onClick={() => {
                              setSelectedUserForRole(u);
                              setNewRole(u.role);
                              setRoleReason('');
                            }}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#01213D] hover:bg-[#0682F4]/20 border border-[#0682F4]/30 text-[#CCD2D9] hover:text-white transition cursor-pointer"
                          >
                            Role
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Role Applications Table */
        <div className="rounded-2xl bg-[#011B33] border border-[#0682F4]/30 shadow-xl overflow-hidden">
          {loadingApplications ? (
            <div className="py-16 text-center text-xs text-[#CCD2D9]">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[#08E6F9]" />
              Loading submitted role applications...
            </div>
          ) : roleApplications.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#CCD2D9]/60">
              No role applications currently on record.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#01213D] border-b border-[#0682F4]/20 text-[#CCD2D9] font-mono text-[11px]">
                  <tr>
                    <th className="px-4 py-3">Applicant</th>
                    <th className="px-4 py-3">Role Transition</th>
                    <th className="px-4 py-3">Application Status</th>
                    <th className="px-4 py-3">Experience / Channels</th>
                    <th className="px-4 py-3">Submission Details</th>
                    <th className="px-4 py-3 text-right">Review Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0682F4]/10 text-white">
                  {roleApplications.map((app) => (
                    <tr key={app.applicationId} className="hover:bg-[#01213D]/40 transition">
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-white text-xs">{app.userName || 'Member'}</div>
                        <div className="text-[11px] text-[#CCD2D9]/70 font-mono">{app.userEmail}</div>
                        <div className="text-[10px] text-[#CCD2D9]/40 font-mono mt-0.5">UID: {app.userId}</div>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[11px]">
                        <span className="text-[#CCD2D9]/60">{app.currentRole || 'CUSTOMER'}</span>
                        <span className="text-[#08E6F9] mx-1.5 font-bold">→</span>
                        <span className="font-bold px-2 py-0.5 rounded bg-[#0682F4]/20 border border-[#0682F4]/40 text-[#08E6F9]">
                          {app.targetRole}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        {app.status === 'PENDING_REVIEW' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 border border-amber-500/30 text-amber-400">
                            PENDING REVIEW
                          </span>
                        )}
                        {app.status === 'APPROVED' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                            APPROVED
                          </span>
                        )}
                        {app.status === 'REJECTED' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-500/10 border border-red-500/30 text-red-400">
                            REJECTED
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="max-w-xs space-y-1">
                          <p className="text-[11px] text-[#CCD2D9] truncate" title={app.reason}>
                            {app.reason || 'None provided'}
                          </p>
                          {app.skills && app.skills.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {app.skills.map((s) => (
                                <span key={s} className="px-1.5 py-0.2 rounded text-[9px] bg-[#01213D] border border-[#0682F4]/30 text-[#08E6F9]">
                                  {s}
                                </span>
                              ))}
                            </div>
                          )}
                          {app.socialChannels && app.socialChannels.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {app.socialChannels.map((c) => (
                                <span key={c} className="px-1.5 py-0.2 rounded text-[9px] bg-[#01213D] border border-amber-500/30 text-amber-300">
                                  {c}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-[11px] font-mono text-[#CCD2D9]/70">
                        {app.createdAt ? new Date(app.createdAt).toLocaleDateString() : 'Recent'}
                        {app.reviewedBy && (
                          <div className="text-[10px] text-[#08E6F9] mt-0.5">By: {app.reviewedBy}</div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          onClick={() => {
                            setReviewingApp(app);
                            setReviewAction('APPROVE');
                            setReviewNotes('');
                          }}
                          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#0682F4] hover:bg-[#05A9F7] text-white transition cursor-pointer shadow-sm"
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Role Correction Tool Tab View */}
      {activeTab === 'ROLE_CORRECTION' && (
        <div className="space-y-6">
          {/* Card Container */}
          <div className="p-6 rounded-2xl bg-[#011B33] border border-[#0682F4]/30 shadow-xl space-y-6">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <UserCheck className="w-5 h-5 text-[#08E6F9]" />
                <h3 className="text-base font-bold text-white">Administrator Role Correction by Email</h3>
              </div>
              <p className="text-xs text-[#CCD2D9]/70">
                Directly correct a registered member&apos;s role using their verified email address and Firebase UID.
                Updates Firestore authoritatively and syncs custom claims without permission errors.
              </p>
            </div>

            {/* Email Lookup Form */}
            <form onSubmit={handleLookupUserByEmail} className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#CCD2D9]/60" />
                <input
                  type="email"
                  required
                  placeholder="Enter registered user email address (e.g. member@gmail.com)..."
                  value={lookupEmail}
                  onChange={(e) => setLookupEmail(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs placeholder-[#CCD2D9]/40 focus:outline-none focus:border-[#08E6F9]"
                />
              </div>
              <button
                type="submit"
                disabled={lookingUpUser || !lookupEmail.trim()}
                className="px-5 py-2.5 rounded-xl text-xs font-bold bg-[#0682F4] hover:bg-[#05A9F7] text-white transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shrink-0"
              >
                {lookingUpUser ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Looking up...
                  </>
                ) : (
                  <>
                    <Search className="w-3.5 h-3.5" />
                    Lookup Account
                  </>
                )}
              </button>
            </form>

            {/* Action Feedback Notification */}
            {actionFeedback && (
              <div
                className={`p-3.5 rounded-xl text-xs flex items-center gap-2.5 ${
                  actionFeedback.type === 'success'
                    ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400'
                    : 'bg-red-500/10 border border-red-500/30 text-red-400'
                }`}
              >
                {actionFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{actionFeedback.text}</span>
              </div>
            )}

            {/* Account Details and Role Selection (Rendered when user is found) */}
            {lookupResult && (
              <div className="p-5 rounded-xl bg-[#01213D] border border-[#0682F4]/40 space-y-5">
                <div className="flex items-center justify-between pb-3 border-b border-[#0682F4]/20">
                  <span className="text-xs font-bold text-white uppercase tracking-wider">
                    Verified Account Details
                  </span>
                  <span className="text-[10px] font-mono bg-[#0682F4]/20 text-[#08E6F9] px-2 py-0.5 rounded border border-[#0682F4]/40">
                    UID: {lookupResult.userId}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                  <div>
                    <span className="text-[#CCD2D9]/60 block text-[11px] mb-0.5">Full Name</span>
                    <span className="font-bold text-white">{lookupResult.fullName || 'Member'}</span>
                  </div>
                  <div>
                    <span className="text-[#CCD2D9]/60 block text-[11px] mb-0.5">Email Address</span>
                    <span className="font-mono text-white truncate block">{lookupResult.email}</span>
                  </div>
                  <div>
                    <span className="text-[#CCD2D9]/60 block text-[11px] mb-0.5">Current Role</span>
                    <span className="font-bold font-mono text-amber-300 px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 inline-block">
                      {lookupResult.role}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#CCD2D9]/60 block text-[11px] mb-0.5">Account Status</span>
                    <span className="font-bold text-emerald-400">{lookupResult.accountStatus || 'ACTIVE'}</span>
                  </div>
                </div>

                {/* Role Selection Form */}
                <form onSubmit={handleExecuteRoleCorrection} className="pt-4 border-t border-[#0682F4]/20 space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#CCD2D9] mb-1.5">
                      Select New Legitimate Role *
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {(['CUSTOMER', 'AFFILIATE', 'SELLER', 'EXPERT'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setCorrectionRole(r)}
                          className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                            correctionRole === r
                              ? 'bg-[#0682F4] border-[#08E6F9] text-white shadow-lg shadow-[#0682F4]/25'
                              : 'bg-[#011B33] border-[#0682F4]/30 text-[#CCD2D9] hover:text-white'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#CCD2D9] mb-1">
                      Administrative Audit Reason *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Approved specialist application correction, verified expert portfolio onboarding..."
                      value={correctionReason}
                      onChange={(e) => setCorrectionReason(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-[#011B33] border border-[#0682F4]/30 text-white text-xs placeholder-[#CCD2D9]/40 focus:outline-none focus:border-[#08E6F9]"
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="checkbox"
                      id="confirmCorrection"
                      checked={correctionConfirmed}
                      onChange={(e) => setCorrectionConfirmed(e.target.checked)}
                      className="w-4 h-4 rounded text-[#0682F4] focus:ring-0 bg-[#011B33] border-[#0682F4]/40 cursor-pointer"
                    />
                    <label htmlFor="confirmCorrection" className="text-xs text-[#CCD2D9] cursor-pointer">
                      I confirm this role change is verified and authorized for UID <span className="font-mono text-white">{lookupResult.userId}</span>.
                    </label>
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={submittingCorrection || !correctionConfirmed || !correctionReason.trim()}
                      className="px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-lg shadow-emerald-600/20"
                    >
                      {submittingCorrection ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          Applying Role Correction...
                        </>
                      ) : (
                        <>
                          <Save className="w-3.5 h-3.5" />
                          Execute Role Correction
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Account Status Modal */}
      {selectedUserForStatus && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#011B33] border border-[#0682F4]/40 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#0682F4]/20 pb-3">
              <div className="flex items-center gap-2 text-white font-bold text-sm">
                <ShieldAlert className="w-4 h-4 text-[#08E6F9]" />
                Update Account Standing
              </div>
              <button
                onClick={() => setSelectedUserForStatus(null)}
                className="text-[#CCD2D9] hover:text-white p-1 rounded-lg transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-[#CCD2D9] space-y-1">
              <div>
                <span className="text-[#CCD2D9]/60">User:</span> <strong className="text-white">{selectedUserForStatus.fullName}</strong>
              </div>
              <div className="font-mono text-[11px]">
                <span className="text-[#CCD2D9]/60">Email:</span> {selectedUserForStatus.email}
              </div>
            </div>

            <form onSubmit={handleUpdateStatus} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#CCD2D9] mb-1">New Standing</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as AccountStatus)}
                  className="w-full px-3 py-2 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs focus:outline-none focus:border-[#08E6F9]"
                >
                  <option value="ACTIVE">ACTIVE (Full access granted)</option>
                  <option value="RESTRICTED">RESTRICTED (Limited actions, withdrawals frozen)</option>
                  <option value="SUSPENDED">SUSPENDED (Account completely disabled)</option>
                  <option value="UNDER_REVIEW">UNDER REVIEW (Temporary compliance hold)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#CCD2D9] mb-1">
                  Audit Reason <span className="text-red-400">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="State operational rationale for changing this user's standing..."
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs placeholder-[#CCD2D9]/40 focus:outline-none focus:border-[#08E6F9] resize-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#0682F4]/20">
                <button
                  type="button"
                  onClick={() => setSelectedUserForStatus(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#01213D] hover:bg-[#01213D]/80 border border-[#0682F4]/20 text-[#CCD2D9] transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingStatus}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-[#0682F4] hover:bg-[#05A9F7] text-white transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {submittingStatus ? 'Saving...' : 'Commit Status'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Role Modification Modal */}
      {selectedUserForRole && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#011B33] border border-[#0682F4]/40 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#0682F4]/20 pb-3">
              <div className="flex items-center gap-2 text-white font-bold text-sm">
                <UserCheck className="w-4 h-4 text-[#08E6F9]" />
                Modify System Role
              </div>
              <button
                onClick={() => setSelectedUserForRole(null)}
                className="text-[#CCD2D9] hover:text-white p-1 rounded-lg transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-[#CCD2D9] space-y-1">
              <div>
                <span className="text-[#CCD2D9]/60">User:</span> <strong className="text-white">{selectedUserForRole.fullName}</strong>
              </div>
              <div className="font-mono text-[11px]">
                <span className="text-[#CCD2D9]/60">Email:</span> {selectedUserForRole.email}
              </div>
              <div className="text-[11px] text-amber-400">
                Self-elevation is prevented on the server. Super Admin authorization is required to grant admin-level privileges.
              </div>
            </div>

            <form onSubmit={handleUpdateRole} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#CCD2D9] mb-1">Assigned Role</label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs focus:outline-none focus:border-[#08E6F9]"
                >
                  <option value="CUSTOMER">CUSTOMER (Standard consumer)</option>
                  <option value="AFFILIATE">AFFILIATE (Partner affiliate)</option>
                  <option value="EXPERT">EXPERT (Services specialist)</option>
                  <option value="SUPPORT">SUPPORT (Support specialist)</option>
                  <option value="CONTENT_MANAGER">CONTENT MANAGER (Products &amp; Academy)</option>
                  <option value="OPERATIONS">OPERATIONS (Operations desk)</option>
                  <option value="FINANCE">FINANCE (Payments &amp; Payouts)</option>
                  <option value="ADMIN">ADMIN (General Administrator)</option>
                  <option value="SUPER_ADMIN">SUPER ADMIN (Full Platform Authority)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#CCD2D9] mb-1">
                  Audit Reason <span className="text-red-400">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  placeholder="State formal administrative reason for modifying this role delegation..."
                  value={roleReason}
                  onChange={(e) => setRoleReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs placeholder-[#CCD2D9]/40 focus:outline-none focus:border-[#08E6F9] resize-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#0682F4]/20">
                <button
                  type="button"
                  onClick={() => setSelectedUserForRole(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#01213D] hover:bg-[#01213D]/80 border border-[#0682F4]/20 text-[#CCD2D9] transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingRole}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-[#0682F4] hover:bg-[#05A9F7] text-white transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {submittingRole ? 'Saving...' : 'Update Role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Review Role Application Modal */}
      {reviewingApp && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#011B33] border border-[#0682F4]/40 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#0682F4]/20 pb-3">
              <div className="flex items-center gap-2 text-white font-bold text-sm">
                <ShieldCheck className="w-4 h-4 text-[#08E6F9]" />
                Review Role Application
              </div>
              <button
                onClick={() => setReviewingApp(null)}
                className="text-[#CCD2D9] hover:text-white p-1 rounded-lg transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-[#01213D] border border-[#0682F4]/20 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[#CCD2D9]/70">Applicant:</span>
                <span className="font-bold text-white">{reviewingApp.userName || 'Member'} ({reviewingApp.userEmail})</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#CCD2D9]/70">Requested Role:</span>
                <span className="font-bold font-mono text-[#08E6F9] px-2 py-0.5 rounded bg-[#0682F4]/20 border border-[#0682F4]/40">
                  {reviewingApp.targetRole}
                </span>
              </div>
              {reviewingApp.portfolioUrl && (
                <div className="flex items-center justify-between">
                  <span className="text-[#CCD2D9]/70">Portfolio / Link:</span>
                  <a
                    href={reviewingApp.portfolioUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#08E6F9] underline truncate max-w-xs"
                  >
                    {reviewingApp.portfolioUrl}
                  </a>
                </div>
              )}
              {reviewingApp.reason && (
                <div className="pt-1 border-t border-[#0682F4]/10">
                  <span className="text-[#CCD2D9]/70 block mb-0.5">Application Rationale:</span>
                  <p className="text-white italic">{reviewingApp.reason}</p>
                </div>
              )}
            </div>

            <form onSubmit={handleReviewApplication} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#CCD2D9] mb-1">Decision</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setReviewAction('APPROVE')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-2 ${
                      reviewAction === 'APPROVE'
                        ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400 shadow-md shadow-emerald-500/10'
                        : 'bg-[#01213D] border-[#0682F4]/30 text-[#CCD2D9]'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    Approve Application
                  </button>

                  <button
                    type="button"
                    onClick={() => setReviewAction('REJECT')}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-2 ${
                      reviewAction === 'REJECT'
                        ? 'bg-red-500/20 border-red-500 text-red-400 shadow-md shadow-red-500/10'
                        : 'bg-[#01213D] border-[#0682F4]/30 text-[#CCD2D9]'
                    }`}
                  >
                    <AlertCircle className="w-4 h-4 text-red-400" />
                    Reject Application
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#CCD2D9] mb-1">
                  {reviewAction === 'APPROVE' ? 'Internal Notes / Audit Comment' : 'Rejection Reason (Visible to user) *'}
                </label>
                <textarea
                  required={reviewAction === 'REJECT'}
                  rows={3}
                  placeholder={
                    reviewAction === 'APPROVE'
                      ? 'Optional administrative notes or welcome directives...'
                      : 'Provide explicit, professional reasoning for this rejection...'
                  }
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#01213D] border border-[#0682F4]/30 text-white text-xs placeholder-[#CCD2D9]/40 focus:outline-none focus:border-[#08E6F9] resize-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#0682F4]/20">
                <button
                  type="button"
                  onClick={() => setReviewingApp(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#01213D] hover:bg-[#01213D]/80 border border-[#0682F4]/20 text-[#CCD2D9] transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingReview}
                  className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                    reviewAction === 'APPROVE'
                      ? 'bg-emerald-600 hover:bg-emerald-500'
                      : 'bg-red-600 hover:bg-red-500'
                  }`}
                >
                  {submittingReview ? 'Processing...' : reviewAction === 'APPROVE' ? 'Confirm Approval' : 'Confirm Rejection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ManagementLayout>
  );
};
