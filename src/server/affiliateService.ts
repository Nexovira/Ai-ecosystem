import { db, auth } from "../lib/supabaseRecords";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
} from "../lib/supabaseRecords";
import {
  AffiliateStatus,
  AffiliateApplication,
  AffiliateProfile,
  EligibleOffer,
  CommissionRecord,
  ReferralClickEvent,
  AffiliateWallet,
  PayoutProfile,
  PayoutRequest,
  CommissionStatus,
  PayoutStatus,
  PaystackBank,
} from '../types/affiliate';
import { notificationService } from './notificationService';
import { walletService } from './walletService';
import { sanitizeSupabaseData } from '../utils/productNormalization';

class AffiliateService {
  private applications: Map<string, AffiliateApplication> = new Map();
  private affiliates: Map<string, AffiliateProfile> = new Map(); // keyed by affiliateId
  private affiliateByUserId: Map<string, string> = new Map(); // userId -> affiliateId
  private affiliateByCode: Map<string, string> = new Map(); // code -> affiliateId
  private offers: Map<string, EligibleOffer> = new Map();
  private clicks: Map<string, ReferralClickEvent> = new Map();
  private commissions: Map<string, CommissionRecord> = new Map();
  private payouts: Map<string, PayoutRequest> = new Map();
  private initialized: boolean = false;

  constructor() {}

  public async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      if (db) {
        // Sync applications from Supabase single source of truth
        const appSnap = await getDocs(collection(db, 'affiliateApplications'));
        if (appSnap && !appSnap.empty) {
          appSnap.forEach((docSnap) => {
            const data = docSnap.data() as AffiliateApplication;
            const id = data.applicationId || docSnap.id;
            this.applications.set(id, { ...data, applicationId: id });
          });
        }

        // Sync affiliate profiles from Supabase
        const affSnap = await getDocs(collection(db, 'affiliateProfiles'));
        if (affSnap && !affSnap.empty) {
          affSnap.forEach((docSnap) => {
            const data = docSnap.data() as AffiliateProfile;
            const id = data.affiliateId || docSnap.id;
            this.affiliates.set(id, { ...data, affiliateId: id });
            this.affiliateByUserId.set(data.userId, id);
            this.affiliateByCode.set(data.affiliateCode.toUpperCase(), id);
          });
        }

        // Load offers explicitly configured by management; do not seed fictional products or rates.
        const offerSnap = await getDocs(collection(db, 'eligibleOffers'));
        if (offerSnap && !offerSnap.empty) {
          offerSnap.forEach((docSnap) => {
            const data = docSnap.data() as EligibleOffer;
            const id = data.offerId || docSnap.id;
            this.offers.set(id, { ...data, offerId: id });
          });
        }

        // Sync commissions from Supabase
        const commSnap = await getDocs(collection(db, 'affiliateCommissions'));
        if (commSnap && !commSnap.empty) {
          commSnap.forEach((docSnap) => {
            const data = docSnap.data() as CommissionRecord;
            const id = data.commissionId || docSnap.id;
            this.commissions.set(id, { ...data, commissionId: id });
          });
        }

        // Sync payouts from Supabase
        const paySnap = await getDocs(collection(db, 'affiliatePayouts'));
        if (paySnap && !paySnap.empty) {
          paySnap.forEach((docSnap) => {
            const data = docSnap.data() as PayoutRequest;
            const id = data.payoutId || docSnap.id;
            this.payouts.set(id, { ...data, payoutId: id });
          });
        }
      }
      this.initialized = true;
    } catch (err) {
      this.initialized = false;
      console.error('Supabase affiliate initialization failed:', err);
      throw new Error('Affiliate data could not be loaded from Supabase.');
    }
  }

  // ==========================================
  // Affiliate Applications & RBAC Management
  // ==========================================

  public async submitApplication(params: {
    userId: string;
    fullName: string;
    email: string;
    phone: string;
    promotionChannels: string[];
    platformLinks?: string;
    audienceDescription: string;
    promotionalExperience: string;
    preferredCategories: string[];
    additionalInfo?: string;
  }): Promise<{ success: boolean; application?: AffiliateApplication; error?: string }> {
    await this.initialize();

    // Check existing affiliate status
    const existingAffId = this.affiliateByUserId.get(params.userId);
    if (existingAffId) {
      const aff = this.affiliates.get(existingAffId);
      if (aff && aff.status === 'APPROVED') {
        return { success: false, error: 'You are already an approved Nexovira Affiliate.' };
      }
    }

    // Check existing pending application in memory
    for (const app of this.applications.values()) {
      if (app.userId === params.userId && app.status === 'PENDING_REVIEW') {
        return {
          success: false,
          error: 'You already have an affiliate application under review. Please wait for management approval.',
        };
      }
    }

    const applicationId = `aff-app-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const application: AffiliateApplication = {
      applicationId,
      userId: params.userId,
      fullName: params.fullName,
      email: params.email,
      phone: params.phone,
      promotionChannels: params.promotionChannels || [],
      platformLinks: params.platformLinks,
      audienceDescription: params.audienceDescription,
      promotionalExperience: params.promotionalExperience,
      preferredCategories: params.preferredCategories || [],
      additionalInfo: params.additionalInfo,
      status: 'PENDING_REVIEW',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.applications.set(applicationId, application);

    if (db) {
      try {
        await setDoc(doc(db, 'affiliateApplications', applicationId), sanitizeSupabaseData(application));
      } catch (err) {
        this.applications.delete(applicationId);
        console.error('Affiliate application persistence failed:', err);
        return { success: false, error: 'Your application could not be saved. Please try again.' };
      }
    } else {
      this.applications.delete(applicationId);
      return { success: false, error: 'Affiliate application storage is unavailable.' };
    }

    // Dispatch authoritative notifications
    notificationService.dispatch({
      recipientUserId: params.userId,
      type: 'AFFILIATE_APPLICATION_RECEIVED',
      category: 'AFFILIATE',
      title: 'Affiliate Application Received',
      message: 'Your Nexovira Affiliate Partner application has been received and queued for review.',
      relatedEntityType: 'AFFILIATE_APPLICATION',
      relatedEntityId: applicationId,
      actionUrl: '/affiliate',
      priority: 'NORMAL',
      idempotencyKey: `aff_app_sub_${applicationId}`,
    }).catch(() => {});

    notificationService.dispatchToManagement({
      type: 'NEW_AFFILIATE_APPLICATION',
      category: 'MANAGEMENT',
      title: 'New Affiliate Partner Application',
      message: `${params.fullName} (${params.email}) has applied to join the Nexovira Affiliate Program.`,
      relatedEntityType: 'AFFILIATE_APPLICATION',
      relatedEntityId: applicationId,
      actionUrl: '/management/affiliate',
      priority: 'NORMAL',
      idempotencyKey: `aff_app_mgmt_${applicationId}`,
    }).catch(() => {});

    return { success: true, application };
  }

  public async reviewApplication(params: {
    applicationId: string;
    status: 'APPROVED' | 'REJECTED';
    reviewNotes?: string;
    reviewedBy: string;
    userRole: string;
  }): Promise<{ success: boolean; application?: AffiliateApplication; profile?: AffiliateProfile; error?: string }> {
    await this.initialize();

    if (!['ADMIN', 'SUPER_ADMIN', 'MODERATOR'].includes(params.userRole)) {
      return { success: false, error: 'Forbidden: Management role required.' };
    }

    const application = this.applications.get(params.applicationId);
    if (!application) {
      return { success: false, error: 'Affiliate application not found.' };
    }

    application.status = params.status;
    application.reviewedBy = params.reviewedBy;
    application.reviewedDate = new Date().toISOString();
    application.reviewNotes = params.reviewNotes;
    application.updatedAt = new Date().toISOString();

    let profile: AffiliateProfile | undefined;

    if (params.status === 'APPROVED') {
      let affId = this.affiliateByUserId.get(application.userId);
      let affCode = '';

      if (!affId) {
        affId = `aff-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
        // Derive a stable, collision-resistant code from the persisted application ID.
        affCode = `NEX-AFF-${String(application.applicationId).replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;
      } else {
        const existing = this.affiliates.get(affId);
        affCode = existing?.affiliateCode || `NEX-AFF-${String(application.applicationId).replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;
      }

      profile = {
        affiliateId: affId,
        userId: application.userId,
        affiliateCode: affCode,
        fullName: application.fullName,
        email: application.email,
        phone: application.phone,
        status: 'APPROVED',
        promotionChannels: application.promotionChannels,
        audienceDescription: application.audienceDescription,
        totalClicks: 0,
        totalConversions: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      this.affiliates.set(affId, profile);
      this.affiliateByUserId.set(application.userId, affId);
      this.affiliateByCode.set(affCode.toUpperCase(), affId);

      if (db) {
        try {
          await setDoc(doc(db, 'affiliateProfiles', affId), sanitizeSupabaseData(profile));

          // Also mark user record in Supabase as having affiliate role and capability
          const existingUserDoc = await getDoc(doc(db, 'users', application.userId)).catch(() => null);
          if (existingUserDoc && existingUserDoc.exists()) {
            await setDoc(
              doc(db, 'users', application.userId),
              sanitizeSupabaseData({
                role: 'AFFILIATE',
                pendingRole: null,
                roleApplicationId: application.applicationId,
                updatedAt: new Date().toISOString(),
              }),
              { merge: true }
            );
          } else {
            await setDoc(
              doc(db, 'users', application.userId),
              sanitizeSupabaseData({
                userId: application.userId,
                fullName: application.fullName,
                email: application.email,
                role: 'AFFILIATE',
                pendingRole: null,
                roleApplicationId: application.applicationId,
                accountStatus: 'ACTIVE',
                emailVerified: true,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              })
            );
          }
        } catch (err) {
          console.error('Approved affiliate profile persistence failed:', err);
          throw new Error('The affiliate profile could not be saved. The application review was not completed.');
        }
      } else {
        throw new Error('Affiliate profile storage is unavailable.');
      }
    }

    if (db) {
      try {
        await updateDoc(
          doc(db, 'affiliateApplications', application.applicationId),
          sanitizeSupabaseData({
            status: application.status,
            reviewedBy: application.reviewedBy,
            reviewedDate: application.reviewedDate,
            reviewNotes: application.reviewNotes || null,
            updatedAt: application.updatedAt,
          })
        );
      } catch (err) {
        console.error('Affiliate application review persistence failed:', err);
        throw new Error('The application review could not be saved. Please retry.');
      }
    } else {
      throw new Error('Affiliate application storage is unavailable.');
    }

    if (params.status === 'APPROVED') {
      notificationService.dispatch({
        recipientUserId: application.userId,
        type: 'AFFILIATE_APPLICATION_APPROVED',
        category: 'AFFILIATE',
        title: 'Affiliate Application Approved!',
        message: 'Congratulations! Your application to the Nexovira Affiliate Program has been approved. Your unique referral links are ready to share.',
        relatedEntityType: 'AFFILIATE_APPLICATION',
        relatedEntityId: application.applicationId,
        actionUrl: '/affiliate/dashboard',
        priority: 'HIGH',
        idempotencyKey: `aff_approved_${application.applicationId}`,
      }).catch(() => {});
    } else {
      notificationService.dispatch({
        recipientUserId: application.userId,
        type: 'AFFILIATE_APPLICATION_REJECTED',
        category: 'AFFILIATE',
        title: 'Affiliate Application Status',
        message: 'Your Nexovira Affiliate Program application has been reviewed and declined at this time.',
        relatedEntityType: 'AFFILIATE_APPLICATION',
        relatedEntityId: application.applicationId,
        actionUrl: '/affiliate',
        priority: 'NORMAL',
        idempotencyKey: `aff_rejected_${application.applicationId}`,
      }).catch(() => {});
    }

    return { success: true, application, profile };
  }

  public getAffiliateStatus(userId: string): {
    status: AffiliateStatus;
    application?: AffiliateApplication;
    profile?: AffiliateProfile;
  } {
    // Find latest application for this user
    let latestApp: AffiliateApplication | undefined;
    for (const app of this.applications.values()) {
      if (app.userId === userId) {
        if (!latestApp || new Date(app.createdAt).getTime() > new Date(latestApp.createdAt).getTime()) {
          latestApp = app;
        }
      }
    }

    let affId = this.affiliateByUserId.get(userId);
    let profile = affId ? this.affiliates.get(affId) : undefined;

    // Never invent a replacement affiliate code when an approved profile is missing.
    // The approval remains visible, but management must repair the persisted profile.

    if (profile) {
      return {
        status: profile.status,
        profile,
        application: latestApp,
      };
    }

    if (latestApp) {
      return { status: latestApp.status, application: latestApp };
    }

    return { status: 'NOT_APPLIED' };
  }

  public getAffiliateByUserId(userId: string): AffiliateProfile | null {
    const affId = this.affiliateByUserId.get(userId);
    if (!affId) return null;
    return this.affiliates.get(affId) || null;
  }

  public getAffiliateByCode(code: string): AffiliateProfile | null {
    const affId = this.affiliateByCode.get(code.toUpperCase().trim());
    if (!affId) return null;
    return this.affiliates.get(affId) || null;
  }

  // ==========================================
  // Offers & Referral Link Generation
  // ==========================================

  public getOffers(activeOnly: boolean = true): EligibleOffer[] {
    const list = Array.from(this.offers.values());
    if (activeOnly) {
      return list.filter((o) => o.status === 'ACTIVE' && o.commissionEnabled);
    }
    return list;
  }

  public getOfferById(offerId: string): EligibleOffer | null {
    return this.offers.get(offerId) || null;
  }

  public getOfferByTarget(targetId: string): EligibleOffer | null {
    for (const off of this.offers.values()) {
      if (off.targetId === targetId && off.status === 'ACTIVE' && off.commissionEnabled) {
        return off;
      }
    }
    return null;
  }

  public async saveOffer(offerData: Partial<EligibleOffer>, userRole: string): Promise<EligibleOffer> {
    await this.initialize();
    if (!['ADMIN', 'SUPER_ADMIN', 'MODERATOR'].includes(userRole)) {
      throw new Error('Forbidden: Management access required.');
    }

    const offerId = offerData.offerId || `off-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const existing = this.offers.get(offerId);
    const targetId = String(offerData.targetId || existing?.targetId || '').trim();
    const targetTitle = String(offerData.targetTitle || existing?.targetTitle || '').trim();
    const targetSlug = String(offerData.targetSlug || existing?.targetSlug || '').trim().replace(/^\/+|\/+$/g, '');
    const commissionType = offerData.commissionType || existing?.commissionType || 'PERCENTAGE';
    const commissionEnabled = offerData.commissionEnabled ?? existing?.commissionEnabled ?? false;
    const commissionValue = offerData.commissionValue ?? existing?.commissionValue ?? 0;

    if (!targetId || !targetTitle || !targetSlug) throw new Error('Offer target ID, title, and URL slug are required.');
    if (!Number.isFinite(commissionValue) || commissionValue < 0 || (commissionEnabled && commissionValue <= 0)) {
      throw new Error('Enter a valid positive commission value for an enabled offer.');
    }
    if (commissionType === 'PERCENTAGE' && commissionValue > 100) {
      throw new Error('Percentage commission cannot exceed 100%.');
    }

    const updated: EligibleOffer = {
      offerId,
      offerType: offerData.offerType || existing?.offerType || 'MARKETPLACE_PRODUCT',
      targetId,
      targetTitle,
      targetSlug,
      targetImage: offerData.targetImage || existing?.targetImage,
      targetCategory: offerData.targetCategory || existing?.targetCategory,
      targetPrice: offerData.targetPrice ?? existing?.targetPrice ?? 0,
      commissionEnabled,
      commissionType,
      commissionValue,
      currency: 'NGN',
      minPayoutConditions: offerData.minPayoutConditions || existing?.minPayoutConditions,
      status: offerData.status || existing?.status || (commissionEnabled ? 'ACTIVE' : 'PAUSED'),
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (!db) throw new Error('Affiliate offer storage is unavailable.');
    await setDoc(doc(db, 'eligibleOffers', offerId), updated, { merge: true });
    this.offers.set(offerId, updated);
    return updated;
  }

  public async deleteOffer(
    offerId: string,
    userRole: string
  ): Promise<{ success: boolean; mode: 'DEACTIVATED'; message: string }> {
    await this.initialize();
    if (!['ADMIN', 'SUPER_ADMIN', 'MODERATOR'].includes(userRole)) {
      throw new Error('Forbidden: Management access required.');
    }

    const offer = this.offers.get(offerId);
    if (!offer) throw new Error(`Offer not found: ${offerId}`);

    // Keep offer history intact so existing referral and commission records remain auditable.
    const paused: EligibleOffer = {
      ...offer,
      status: 'PAUSED',
      commissionEnabled: false,
      updatedAt: new Date().toISOString(),
    };
    if (!db) throw new Error('Affiliate offer storage is unavailable.');
    await updateDoc(doc(db, 'eligibleOffers', offerId), {
      status: paused.status,
      commissionEnabled: false,
      updatedAt: paused.updatedAt,
    });
    this.offers.set(offerId, paused);
    return {
      success: true,
      mode: 'DEACTIVATED',
      message: 'Offer paused. Historical referral and commission records have been preserved.',
    };
  }

  public generateReferralLink(
    userId: string,
    offerId?: string,
    originUrl: string = 'http://localhost:3000'
  ): {
    success: boolean;
    shareableUrl?: string;
    affiliateCode?: string;
    destination?: string;
    offerTitle?: string;
    error?: string;
  } {
    const affiliate = this.getAffiliateByUserId(userId);
    if (!affiliate || affiliate.status !== 'APPROVED') {
      return { success: false, error: 'Only approved affiliates can generate referral links.' };
    }

    // MANDATORY PAYOUT PREREQUISITE ENFORCEMENT
    if (!affiliate.payoutProfile || !affiliate.payoutProfile.isVerified) {
      return {
        success: false,
        error: 'Mandatory payout setup required: Please verify your bank account details before generating promotional links.',
      };
    }

    if (!offerId) {
      // General platform / marketplace referral link
      const shareableUrl = `${originUrl}/r/${affiliate.affiliateCode}`;
      return {
        success: true,
        shareableUrl,
        affiliateCode: affiliate.affiliateCode,
        destination: '/marketplace',
        offerTitle: 'Nexovira General Marketplace',
      };
    }

    const offer = this.getOfferById(offerId);
    if (!offer || !offer.commissionEnabled || offer.status !== 'ACTIVE') {
      return { success: false, error: 'The selected offer is not currently active for affiliate referrals.' };
    }

    let destinationPath = '/';
    if (offer.offerType === 'MARKETPLACE_PRODUCT') {
      destinationPath = `/marketplace/product/${offer.targetSlug}`;
    } else if (offer.offerType === 'ACADEMY_COURSE') {
      destinationPath = `/academy/courses/${offer.targetSlug}`;
    } else if (offer.offerType === 'DIGITAL_PRODUCT') {
      destinationPath = `/digital-products/${offer.targetSlug}`;
    } else if (offer.offerType === 'PLATFORM') {
      destinationPath = offer.targetSlug.startsWith('/') ? offer.targetSlug : `/${offer.targetSlug}`;
    }

    const shareableUrl = `${originUrl}/r/${affiliate.affiliateCode}/${offer.targetSlug}?offer=${offer.offerId}`;

    return {
      success: true,
      shareableUrl,
      affiliateCode: affiliate.affiliateCode,
      destination: destinationPath,
      offerTitle: offer.targetTitle,
    };
  }

  // ==========================================
  // Referral Tracking & Attribution Engine
  // ==========================================

  public async trackReferralClick(params: {
    affiliateCode: string;
    destinationSlug?: string;
    offerId?: string;
    ipHash?: string;
    userAgent?: string;
  }): Promise<{ success: boolean; referralId?: string; targetPath: string; affiliate?: AffiliateProfile }> {
    await this.initialize();

    const affiliate = this.getAffiliateByCode(params.affiliateCode);
    if (!affiliate || affiliate.status !== 'APPROVED') {
      // If code invalid or affiliate suspended, default gracefully to marketplace without tracking
      return { success: false, targetPath: '/marketplace' };
    }

    const referralId = `ref-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    let targetPath = '/marketplace';

    // Resolve only a currently active offer and route by its actual product type.
    if (params.destinationSlug) {
      const requestedOffer = params.offerId ? this.getOfferById(params.offerId) : null;
      const offer = requestedOffer && requestedOffer.targetSlug === params.destinationSlug
        ? requestedOffer
        : Array.from(this.offers.values()).find(
            (candidate) => candidate.targetSlug === params.destinationSlug &&
              candidate.status === 'ACTIVE' && candidate.commissionEnabled
          );
      if (offer && offer.status === 'ACTIVE' && offer.commissionEnabled) {
        if (offer.offerType === 'ACADEMY_COURSE') targetPath = `/academy/courses/${offer.targetSlug}`;
        else if (offer.offerType === 'DIGITAL_PRODUCT') targetPath = `/digital-products/${offer.targetSlug}`;
        else if (offer.offerType === 'MARKETPLACE_PRODUCT') targetPath = `/marketplace/product/${offer.targetSlug}`;
        else targetPath = offer.targetSlug.startsWith('/') ? offer.targetSlug : `/${offer.targetSlug}`;
      }
    }

    const clickEvent: ReferralClickEvent = {
      referralId,
      affiliateId: affiliate.affiliateId,
      affiliateCode: affiliate.affiliateCode,
      destination: targetPath,
      offerId: params.offerId,
      ipHash: params.ipHash,
      userAgent: params.userAgent,
      timestamp: new Date().toISOString(),
      converted: false,
    };

    this.clicks.set(referralId, clickEvent);
    affiliate.totalClicks = (affiliate.totalClicks || 0) + 1;

    if (!db) {
      this.clicks.delete(referralId);
      affiliate.totalClicks = Math.max(0, (affiliate.totalClicks || 1) - 1);
      return { success: false, targetPath };
    }
    try {
      await setDoc(doc(db, 'referralClicks', referralId), clickEvent);
      await updateDoc(doc(db, 'affiliateProfiles', affiliate.affiliateId), {
        totalClicks: affiliate.totalClicks,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      this.clicks.delete(referralId);
      affiliate.totalClicks = Math.max(0, (affiliate.totalClicks || 1) - 1);
      console.error('Affiliate referral click persistence failed:', error);
      return { success: false, targetPath };
    }

    return { success: true, referralId, targetPath, affiliate };
  }

  // ==========================================
  // Commission Calculations & Fulfillments
  // ==========================================

  /**
   * Authoritative Marketplace Commission Calculation & Record
   * Integrates into commerceService order verification
   */
  public async recordMarketplaceCommission(params: {
    orderId: string;
    orderReference: string;
    customerUserId: string;
    grossAmount: number;
    items: Array<{ productId: string; price: number; quantity: number; title: string }>;
    referralCode?: string;
  }): Promise<CommissionRecord | null> {
    await this.initialize();

    if (!params.referralCode) return null;

    const affiliate = this.getAffiliateByCode(params.referralCode);
    if (!affiliate || affiliate.status !== 'APPROVED') {
      console.log(`Affiliate referral [${params.referralCode}] not found or inactive`);
      return null;
    }

    // ANTI-FRAUD: Self-referral prevention
    if (params.customerUserId && affiliate.userId === params.customerUserId) {
      console.warn(`Anti-Fraud Block: Self-referral attempt detected for affiliate ${affiliate.affiliateId}`);
      return null;
    }

    // Check for duplicate commission for this order
    for (const comm of this.commissions.values()) {
      if (comm.sourceId === params.orderId) {
        console.log(`Commission already exists for order ${params.orderId}`);
        return comm;
      }
    }

    // Calculate commission only for items covered by active, management-configured offers.
    let totalCommission = 0;
    let eligibleGross = 0;

    for (const item of params.items) {
      const offer = this.getOfferByTarget(item.productId);
      if (!offer || !offer.commissionEnabled || offer.status !== 'ACTIVE') continue;
      const quantity = Math.max(0, Number(item.quantity) || 0);
      const lineGross = Math.max(0, Number(item.price) || 0) * quantity;
      eligibleGross += lineGross;
      if (offer.commissionType === 'PERCENTAGE') {
        totalCommission += (lineGross * offer.commissionValue) / 100;
      } else {
        totalCommission += offer.commissionValue * quantity;
      }
    }

    if (totalCommission <= 0 || eligibleGross <= 0) return null;
    const effectiveCommissionRate = Math.round((totalCommission / eligibleGross) * 10000) / 100;

    const commissionId = `comm-mkt-${String(params.orderId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120)}-${String(affiliate.affiliateId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)}`;
    const commission: CommissionRecord = {
      commissionId,
      affiliateId: affiliate.affiliateId,
      affiliateCode: affiliate.affiliateCode,
      sourceType: 'MARKETPLACE_PRODUCT',
      sourceId: params.orderId,
      orderReference: params.orderReference,
      customerUserId: params.customerUserId,
      grossTransactionAmount: params.grossAmount,
      commissionType: 'PERCENTAGE',
      commissionRate: effectiveCommissionRate,
      commissionAmount: Math.round(totalCommission),
      currency: 'NGN',
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    this.commissions.set(commissionId, commission);
    affiliate.totalConversions = (affiliate.totalConversions || 0) + 1;

    if (!db) {
      this.commissions.delete(commissionId);
      affiliate.totalConversions = Math.max(0, (affiliate.totalConversions || 1) - 1);
      return null;
    }
    try {
      await setDoc(doc(db, 'affiliateCommissions', commissionId), commission);
    } catch (error) {
      this.commissions.delete(commissionId);
      affiliate.totalConversions = Math.max(0, (affiliate.totalConversions || 1) - 1);
      console.error('Affiliate commission persistence failed:', error);
      return null;
    }
    await updateDoc(doc(db, 'affiliateProfiles', affiliate.affiliateId), {
      totalConversions: affiliate.totalConversions,
      updatedAt: new Date().toISOString(),
    }).catch((error) => console.warn('Affiliate conversion counter update failed:', error));

    // Dispatch real in-app notification to affiliate
    notificationService.dispatch({
      recipientUserId: affiliate.userId,
      type: 'COMMISSION_PENDING',
      category: 'AFFILIATE',
      title: 'New Referral Commission Recorded!',
      message: `You earned a commission of ₦${commission.commissionAmount.toLocaleString()} NGN from qualifying order ${params.orderReference}. Status: PENDING validation.`,
      relatedEntityType: 'COMMISSION',
      relatedEntityId: commissionId,
      actionUrl: '/affiliate/wallet',
      priority: 'NORMAL',
      idempotencyKey: `comm_mkt_notif_${commissionId}`,
    }).catch(() => {});

    // Authoritative Wallet Ledger Integration (Phase 15)
    try {
      const affWallet = await walletService.getOrCreateWallet(
        affiliate.userId,
        'AFFILIATE',
        'AFFILIATE_EARNINGS',
        affiliate.fullName || 'Nexovira Affiliate'
      );
      await walletService.postLedgerEntry({
        walletId: affWallet.walletId,
        entryType: 'CREDIT',
        direction: 'CREDIT',
        balanceCategory: 'PENDING',
        amount: commission.commissionAmount,
        sourceType: 'COMMISSION',
        sourceReferenceId: commissionId,
        description: `Marketplace referral commission: ${params.orderReference}`,
        actorId: 'SYSTEM',
        idempotencyKey: `aff_comm_mkt_${commissionId}`,
        metadata: { orderId: params.orderId, referralCode: params.referralCode },
      });
    } catch (wErr) {
      console.warn('Wallet posting notice for commission:', wErr);
    }

    console.log(`Marketplace commission recorded: ₦${commission.commissionAmount} NGN for affiliate ${affiliate.affiliateCode}`);
    return commission;
  }

  /**
   * Authoritative Academy Scholarship Commission Record
   * Integrates into academyService scholarship fee verification
   */
  public async recordAcademyCommission(params: {
    applicationId: string;
    applicationReference: string;
    customerUserId: string;
    courseId: string;
    amount: number; // ₦4,500
    referralCode?: string;
  }): Promise<CommissionRecord | null> {
    await this.initialize();

    if (!params.referralCode) return null;

    const affiliate = this.getAffiliateByCode(params.referralCode);
    if (!affiliate || affiliate.status !== 'APPROVED') {
      return null;
    }

    // ANTI-FRAUD: Self-referral prevention
    if (params.customerUserId && affiliate.userId === params.customerUserId) {
      console.warn(`Anti-Fraud Block: Self-referral attempt detected for academy registration by affiliate ${affiliate.affiliateId}`);
      return null;
    }

    // Check duplicate
    for (const comm of this.commissions.values()) {
      if (comm.sourceId === params.applicationId) {
        return comm;
      }
    }

    // Academy commissions require an active offer configured by management.
    const offer = this.getOfferByTarget(params.courseId);
    if (!offer || !offer.commissionEnabled || offer.status !== 'ACTIVE') return null;
    const commissionType: 'PERCENTAGE' | 'FIXED_AMOUNT' = offer.commissionType;
    const commissionRate = offer.commissionValue;
    const commissionAmount = offer.commissionType === 'PERCENTAGE'
      ? Math.round((params.amount * offer.commissionValue) / 100)
      : offer.commissionValue;
    if (!Number.isFinite(commissionAmount) || commissionAmount <= 0) return null;

    const commissionId = `comm-aca-${String(params.applicationId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120)}-${String(affiliate.affiliateId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)}`;
    const commission: CommissionRecord = {
      commissionId,
      affiliateId: affiliate.affiliateId,
      affiliateCode: affiliate.affiliateCode,
      sourceType: 'ACADEMY_COURSE',
      sourceId: params.applicationId,
      orderReference: params.applicationReference,
      customerUserId: params.customerUserId,
      grossTransactionAmount: params.amount,
      commissionType,
      commissionRate,
      commissionAmount,
      currency: 'NGN',
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    this.commissions.set(commissionId, commission);
    affiliate.totalConversions = (affiliate.totalConversions || 0) + 1;

    if (!db) {
      this.commissions.delete(commissionId);
      affiliate.totalConversions = Math.max(0, (affiliate.totalConversions || 1) - 1);
      return null;
    }
    try {
      await setDoc(doc(db, 'affiliateCommissions', commissionId), commission);
    } catch (error) {
      this.commissions.delete(commissionId);
      affiliate.totalConversions = Math.max(0, (affiliate.totalConversions || 1) - 1);
      console.error('Affiliate commission persistence failed:', error);
      return null;
    }
    await updateDoc(doc(db, 'affiliateProfiles', affiliate.affiliateId), {
      totalConversions: affiliate.totalConversions,
      updatedAt: new Date().toISOString(),
    }).catch((error) => console.warn('Affiliate conversion counter update failed:', error));

    // Dispatch real in-app notification to affiliate
    notificationService.dispatch({
      recipientUserId: affiliate.userId,
      type: 'COMMISSION_PENDING',
      category: 'AFFILIATE',
      title: 'New Academy Referral Commission!',
      message: `You earned ₦${commission.commissionAmount.toLocaleString()} NGN from Academy cohort registration (${params.applicationReference}).`,
      relatedEntityType: 'COMMISSION',
      relatedEntityId: commissionId,
      actionUrl: '/affiliate/wallet',
      priority: 'NORMAL',
      idempotencyKey: `comm_aca_notif_${commissionId}`,
    }).catch(() => {});

    // Authoritative Wallet Ledger Integration (Phase 15)
    try {
      const affWallet = await walletService.getOrCreateWallet(
        affiliate.userId,
        'AFFILIATE',
        'AFFILIATE_EARNINGS',
        affiliate.fullName || 'Nexovira Affiliate'
      );
      await walletService.postLedgerEntry({
        walletId: affWallet.walletId,
        entryType: 'CREDIT',
        direction: 'CREDIT',
        balanceCategory: 'PENDING',
        amount: commission.commissionAmount,
        sourceType: 'COMMISSION',
        sourceReferenceId: commissionId,
        description: `Academy enrollment referral commission: ${params.applicationReference}`,
        actorId: 'SYSTEM',
        idempotencyKey: `aff_comm_aca_${commissionId}`,
        metadata: { courseId: params.courseId, referralCode: params.referralCode },
      });
    } catch (wErr) {
      console.warn('Wallet posting notice for academy commission:', wErr);
    }

    console.log(`Academy commission recorded: ₦${commission.commissionAmount} NGN for affiliate ${affiliate.affiliateCode}`);
    return commission;
  }

  // ==========================================
  // Commission Lifecycle & Management Review
  // ==========================================

  public async updateCommissionStatus(params: {
    commissionId: string;
    status: CommissionStatus;
    reversalReason?: string;
    internalNotes?: string;
    userRole: string;
  }): Promise<CommissionRecord> {
    await this.initialize();
    if (!['ADMIN', 'SUPER_ADMIN', 'FINANCE'].includes(params.userRole)) {
      throw new Error('Forbidden: Management access required.');
    }
    if (!['PENDING', 'APPROVED', 'AVAILABLE', 'REVERSED'].includes(params.status)) {
      throw new Error('Use the payout workflow to mark a commission as paid.');
    }

    const commission = this.commissions.get(params.commissionId);
    if (!commission) throw new Error('Commission record not found.');
    if (commission.status === 'PAID' || commission.status === 'REVERSED') {
      if (commission.status === params.status) return commission;
      throw new Error('A paid or reversed commission cannot be changed.');
    }
    if (commission.status === params.status) return commission;

    const affiliate = this.affiliates.get(commission.affiliateId);
    if (!affiliate) throw new Error('Affiliate profile for this commission could not be found.');
    const now = new Date().toISOString();

    // Apply the corresponding wallet movement first. Its idempotency key makes retries safe.
    if (params.status === 'AVAILABLE') {
      if (!['PENDING', 'APPROVED'].includes(commission.status)) {
        throw new Error('Only pending or approved commissions can be released.');
      }
      const wallet = await walletService.getOrCreateWallet(
        affiliate.userId, 'AFFILIATE', 'AFFILIATE_EARNINGS', affiliate.fullName || 'Nexovira Affiliate'
      );
      // Reconcile a missing pending credit before releasing; the deterministic key prevents duplicates.
      const credit = await walletService.postLedgerEntry({
        walletId: wallet.walletId,
        entryType: 'CREDIT',
        direction: 'CREDIT',
        balanceCategory: 'PENDING',
        amount: commission.commissionAmount,
        sourceType: 'COMMISSION',
        sourceReferenceId: commission.commissionId,
        description: `Affiliate commission credit: ${commission.orderReference || commission.commissionId}`,
        actorId: 'SYSTEM',
        idempotencyKey: `${commission.sourceType === 'ACADEMY_COURSE' ? 'aff_comm_aca_' : 'aff_comm_mkt_'}${commission.commissionId}`,
      });
      if (!credit.success) throw new Error(credit.error || 'Commission credit could not be posted.');
      const release = await walletService.releasePendingToAvailable({
        walletId: wallet.walletId,
        amount: commission.commissionAmount,
        sourceType: 'COMMISSION',
        sourceReferenceId: commission.commissionId,
        description: `Affiliate commission released: ${commission.orderReference || commission.commissionId}`,
        actorId: params.userRole,
        idempotencyKey: `comm_release_${commission.commissionId}`,
      });
      if (!release.success) throw new Error(release.error || 'Commission funds could not be released.');
    } else if (params.status === 'REVERSED') {
      const wallet = await walletService.getOrCreateWallet(
        affiliate.userId, 'AFFILIATE', 'AFFILIATE_EARNINGS', affiliate.fullName || 'Nexovira Affiliate'
      );
      const credit = await walletService.postLedgerEntry({
        walletId: wallet.walletId,
        entryType: 'CREDIT',
        direction: 'CREDIT',
        balanceCategory: 'PENDING',
        amount: commission.commissionAmount,
        sourceType: 'COMMISSION',
        sourceReferenceId: commission.commissionId,
        description: `Affiliate commission credit: ${commission.orderReference || commission.commissionId}`,
        actorId: 'SYSTEM',
        idempotencyKey: `${commission.sourceType === 'ACADEMY_COURSE' ? 'aff_comm_aca_' : 'aff_comm_mkt_'}${commission.commissionId}`,
      });
      if (!credit.success) throw new Error(credit.error || 'Commission credit could not be posted.');
      const reversal = await walletService.postLedgerEntry({
        walletId: wallet.walletId,
        entryType: 'REVERSAL',
        direction: 'DEBIT',
        balanceCategory: commission.status === 'AVAILABLE' ? 'AVAILABLE' : 'PENDING',
        amount: commission.commissionAmount,
        sourceType: 'REFUND_ADJUSTMENT',
        sourceReferenceId: commission.commissionId,
        description: `Commission reversed: ${params.reversalReason || 'Order cancelled or refunded'}`,
        actorId: params.userRole,
        idempotencyKey: `comm_reversal_${commission.commissionId}`,
      });
      if (!reversal.success) throw new Error(reversal.error || 'Commission reversal could not be posted.');
    }

    const next: CommissionRecord = {
      ...commission,
      status: params.status,
      availableDate: params.status === 'AVAILABLE' ? now : commission.availableDate,
      reversalReason: params.status === 'REVERSED'
        ? (params.reversalReason || 'Order cancelled or refunded')
        : commission.reversalReason,
      internalNotes: params.internalNotes || commission.internalNotes,
    };
    if (!db) throw new Error('Affiliate commission storage is unavailable.');
    await updateDoc(doc(db, 'affiliateCommissions', commission.commissionId), {
      status: next.status,
      availableDate: next.availableDate,
      reversalReason: next.reversalReason,
      internalNotes: next.internalNotes,
    });
    Object.assign(commission, next);

    if (params.status === 'AVAILABLE') {
      notificationService.dispatch({
        recipientUserId: affiliate.userId,
        type: 'COMMISSION_AVAILABLE',
        category: 'AFFILIATE',
        title: 'Commission Now Available',
        message: `Your commission of ₦${commission.commissionAmount.toLocaleString()} NGN for ${commission.orderReference || 'a qualifying referral'} is now available for payout.`,
        relatedEntityType: 'COMMISSION',
        relatedEntityId: commission.commissionId,
        actionUrl: '/affiliate/wallet',
        priority: 'NORMAL',
        idempotencyKey: `comm_avail_${commission.commissionId}`,
      }).catch(() => {});
    } else if (params.status === 'REVERSED') {
      notificationService.dispatch({
        recipientUserId: affiliate.userId,
        type: 'COMMISSION_REVERSED',
        category: 'AFFILIATE',
        title: 'Commission Reversed',
        message: `Commission of ₦${commission.commissionAmount.toLocaleString()} NGN was reversed. Reason: ${commission.reversalReason}`,
        relatedEntityType: 'COMMISSION',
        relatedEntityId: commission.commissionId,
        actionUrl: '/affiliate/wallet',
        priority: 'HIGH',
        idempotencyKey: `comm_rev_${commission.commissionId}`,
      }).catch(() => {});
    }
    return commission;
  }


  // ==========================================
  // Affiliate Wallet Engine (Authoritative Phase 15 Integration)
  // ==========================================

  public calculateWallet(affiliateId: string): AffiliateWallet {
    const aff = this.affiliates.get(affiliateId);
    if (aff) {
      const existingWallets = walletService.getAllWallets();
      const affWal = existingWallets.find((w) => w.ownerId === aff.userId && w.walletType === 'AFFILIATE_EARNINGS');
      if (affWal) {
        const reservedForPayouts = Array.from(this.payouts.values())
          .filter((payout) =>
            payout.affiliateId === affiliateId &&
            ['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'PROCESSING'].includes(payout.status)
          )
          .reduce((sum, payout) => sum + payout.amount, 0);
        return {
          affiliateId,
          currency: 'NGN',
          pendingBalance: affWal.pendingBalance,
          availableBalance: Math.max(0, affWal.availableBalance - reservedForPayouts),
          paidBalance: affWal.lifetimeDebited,
          reversedBalance: 0,
          totalEarned: affWal.lifetimeCredited,
          minimumPayoutAmount: 5000,
          lastCalculatedAt: new Date().toISOString(),
        };
      }
    }

    let pendingBalance = 0;
    let availableBalance = 0;
    let paidBalance = 0;
    let reversedBalance = 0;
    let totalEarned = 0;

    for (const comm of this.commissions.values()) {
      if (comm.affiliateId !== affiliateId) continue;

      if (comm.status === 'PENDING' || comm.status === 'APPROVED') {
        pendingBalance += comm.commissionAmount;
      } else if (comm.status === 'AVAILABLE') {
        availableBalance += comm.commissionAmount;
        totalEarned += comm.commissionAmount;
      } else if (comm.status === 'PAID') {
        paidBalance += comm.commissionAmount;
        totalEarned += comm.commissionAmount;
      } else if (comm.status === 'REVERSED') {
        reversedBalance += comm.commissionAmount;
      }
    }

    // Deduct pending/processing payout requests from available balance
    for (const pay of this.payouts.values()) {
      if (pay.affiliateId === affiliateId && (pay.status === 'REQUESTED' || pay.status === 'UNDER_REVIEW' || pay.status === 'PROCESSING')) {
        availableBalance -= pay.amount;
      }
    }

    availableBalance = Math.max(0, availableBalance);

    return {
      affiliateId,
      currency: 'NGN',
      pendingBalance,
      availableBalance,
      paidBalance,
      reversedBalance,
      totalEarned,
      minimumPayoutAmount: 5000, // ₦5,000 NGN minimum threshold
      lastCalculatedAt: new Date().toISOString(),
    };
  }

  public getAffiliateCommissions(affiliateId: string): CommissionRecord[] {
    const list: CommissionRecord[] = [];
    for (const comm of this.commissions.values()) {
      if (comm.affiliateId === affiliateId) {
        list.push(comm);
      }
    }
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public async updateAffiliateProfile(userId: string, data: {
    phone: string;
    platformLinks: string;
    audienceDescription: string;
  }): Promise<{ success: boolean; profile?: AffiliateProfile; error?: string }> {
    await this.initialize();
    const affiliate = this.getAffiliateByUserId(userId);
    if (!affiliate || affiliate.status !== 'APPROVED') {
      return { success: false, error: 'An approved affiliate account is required.' };
    }
    const phone = String(data.phone || '').trim();
    const platformLinks = String(data.platformLinks || '').trim();
    const audienceDescription = String(data.audienceDescription || '').trim();
    if (!phone || phone.length > 40) return { success: false, error: 'Enter a valid contact phone number.' };
    if (platformLinks.length > 2000) return { success: false, error: 'Promotion links are too long.' };
    if (audienceDescription.length > 2000) return { success: false, error: 'Audience description is too long.' };

    const updatedAt = new Date().toISOString();
    const next = { ...affiliate, phone, platformLinks, audienceDescription, updatedAt };
    if (db) {
      try {
        await updateDoc(doc(db, 'affiliateProfiles', affiliate.affiliateId), {
          phone, platformLinks, audienceDescription, updatedAt,
        });
      } catch (error) {
        console.error('Affiliate profile persistence failed:', error);
        return { success: false, error: 'Your profile could not be saved. Please try again.' };
      }
    } else {
      return { success: false, error: 'Affiliate profile storage is unavailable.' };
    }
    this.affiliates.set(affiliate.affiliateId, next);
    return { success: true, profile: next };
  }

  // ==========================================
  // Payout Profile & Bank Verification (Paystack)
  // ==========================================

  private bankVerificationAttempts: Map<string, { count: number; windowStart: number }> = new Map();

  /**
   * Retrieves official bank list from Paystack or authoritative cached directory
   */
  public async getBankList(country: string = 'nigeria'): Promise<{
    success: boolean;
    banks: PaystackBank[];
    isLive: boolean;
    message?: string;
  }> {
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
    const isSecretLive = Boolean(
      paystackSecret &&
      !paystackSecret.includes('sandbox') &&
      !paystackSecret.includes('placeholder')
    );
    if (!isSecretLive) {
      return {
        success: false,
        banks: [],
        isLive: false,
        message: 'Live Paystack credentials are not configured. Bank selection is temporarily unavailable.',
      };
    }

    try {
      const res = await fetch(
        `https://api.paystack.co/bank?country=${encodeURIComponent(country)}&perPage=100`,
        { headers: { Authorization: `Bearer ${paystackSecret}` } }
      );
      const data = await res.json();
      if (!res.ok || !data.status || !Array.isArray(data.data)) {
        return {
          success: false,
          banks: [],
          isLive: false,
          message: data.message || 'Paystack bank directory is temporarily unavailable.',
        };
      }
      const seenCodes = new Set<string>();
      const banks: PaystackBank[] = [];
      for (const bank of data.data) {
        const code = String(bank.code || '').trim();
        if (bank.active !== false && code && !seenCodes.has(code)) {
          seenCodes.add(code);
          banks.push({
            name: bank.name,
            code,
            slug: bank.slug,
            country: bank.country || 'Nigeria',
            currency: bank.currency || 'NGN',
            active: true,
          });
        }
      }
      banks.sort((a, b) => a.name.localeCompare(b.name));
      return { success: true, banks, isLive: true };
    } catch (error) {
      console.error('Paystack bank directory request failed:', error);
      return {
        success: false,
        banks: [],
        isLive: false,
        message: 'Paystack bank directory is temporarily unavailable. Please try again.',
      };
    }
  }

  /**
   * Resolves bank account name using Paystack Account Resolution API
   */
  public async verifyBankAccount(params: {
    accountNumber: string;
    bankCode: string;
    clientIdentifier?: string;
  }): Promise<{
    success: boolean;
    accountName?: string;
    accountNumber?: string;
    bankCode?: string;
    isLive?: boolean;
    error?: string;
  }> {
    const cleanAccount = (params.accountNumber || '').trim();
    const cleanBankCode = (params.bankCode || '').trim();

    // Strict validation
    if (!/^\d{10}$/.test(cleanAccount)) {
      return { success: false, error: 'Account number must be exactly 10 digits.' };
    }
    if (!cleanBankCode) {
      return { success: false, error: 'Valid bank selection is required.' };
    }

    // Abuse control rate-limiting (max 15 attempts / minute)
    const clientId = params.clientIdentifier || cleanAccount;
    const now = Date.now();
    const clientRecord = this.bankVerificationAttempts.get(clientId);
    if (clientRecord && now - clientRecord.windowStart < 60000) {
      if (clientRecord.count >= 15) {
        return {
          success: false,
          error: 'Verification attempt limit reached. Please wait 60 seconds before retrying.',
        };
      }
      clientRecord.count++;
    } else {
      this.bankVerificationAttempts.set(clientId, { count: 1, windowStart: now });
    }

    const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
    const isSecretLive = Boolean(
      paystackSecret &&
      !paystackSecret.includes('sandbox') &&
      !paystackSecret.includes('placeholder')
    );
    if (!isSecretLive) {
      return { success: false, error: 'Live Paystack bank verification is not configured. No bank account has been verified.' };
    }

    try {
      const res = await fetch(
        `https://api.paystack.co/bank/resolve?account_number=${encodeURIComponent(cleanAccount)}&bank_code=${encodeURIComponent(cleanBankCode)}`,
        { headers: { Authorization: `Bearer ${paystackSecret}` } }
      );
      const data = await res.json();
      if (!res.ok || !data.status || !data.data?.account_name) {
        return {
          success: false,
          error: data.message || 'Could not verify this bank account. Check the account number and bank.',
        };
      }
      return {
        success: true,
        accountName: data.data.account_name,
        accountNumber: data.data.account_number || cleanAccount,
        bankCode: cleanBankCode,
        isLive: true,
      };
    } catch (err) {
      console.error('Paystack bank verification request failed:', err);
      return { success: false, error: 'Paystack bank verification is temporarily unavailable. Please try again.' };
    }
  }

  public async updatePayoutProfile(
    userId: string,
    payoutData: {
      bankName: string;
      bankCode: string;
      accountNumber: string;
      accountName: string;
    }
  ): Promise<{ success: boolean; profile?: AffiliateProfile; error?: string }> {
    await this.initialize();

    const affiliate = this.getAffiliateByUserId(userId);
    if (!affiliate) {
      return { success: false, error: 'Affiliate profile not found.' };
    }

    // Verify account ownership and resolve the bank name from Paystack's live directory.
    const verification = await this.verifyBankAccount({
      accountNumber: payoutData.accountNumber,
      bankCode: payoutData.bankCode,
      clientIdentifier: userId,
    });
    if (!verification.success) {
      return { success: false, error: verification.error || 'Bank account verification failed.' };
    }
    const bankDirectory = await this.getBankList('nigeria');
    const verifiedBank = bankDirectory.banks.find((bank) => bank.code === payoutData.bankCode);
    if (!verifiedBank) {
      return { success: false, error: 'The selected bank could not be confirmed in the live Paystack directory.' };
    }

    const payoutProfile: PayoutProfile = {
      bankName: verifiedBank.name,
      bankCode: verifiedBank.code,
      accountNumber: verification.accountNumber || payoutData.accountNumber,
      accountNumberMasked: `******${payoutData.accountNumber.slice(-4)}`,
      accountName: verification.accountName || payoutData.accountName,
      isVerified: true,
      verifiedAt: new Date().toISOString(),
    };
    const updatedAt = new Date().toISOString();
    if (!db) return { success: false, error: 'Affiliate profile storage is unavailable.' };
    try {
      await updateDoc(doc(db, 'affiliateProfiles', affiliate.affiliateId), {
        payoutProfile,
        updatedAt,
      });
    } catch (error) {
      console.error('Affiliate payout profile persistence failed:', error);
      return { success: false, error: 'Bank details could not be saved. Please try again.' };
    }

    affiliate.payoutProfile = payoutProfile;
    affiliate.updatedAt = updatedAt;
    return { success: true, profile: affiliate };
  }

  // ==========================================
  // Payout Requests & Processing
  // ==========================================

  public async requestPayout(
    userId: string,
    requestedAmount?: number
  ): Promise<{ success: boolean; payout?: PayoutRequest; error?: string }> {
    await this.initialize();

    const affiliate = this.getAffiliateByUserId(userId);
    if (!affiliate) {
      return { success: false, error: 'Affiliate account not found.' };
    }

    if (affiliate.status !== 'APPROVED') {
      return { success: false, error: 'Affiliate account is not active or approved for payouts.' };
    }

    if (!affiliate.payoutProfile || !affiliate.payoutProfile.isVerified) {
      return { success: false, error: 'A verified bank payout account is required before requesting withdrawal.' };
    }

    // Concurrency check: Ensure no active pending payout request
    for (const p of this.payouts.values()) {
      if (
        p.affiliateId === affiliate.affiliateId &&
        ['REQUESTED', 'UNDER_REVIEW', 'PROCESSING'].includes(p.status)
      ) {
        return {
          success: false,
          error: 'You already have a payout request currently in progress. Please wait for completion.',
        };
      }
    }

    const wallet = this.calculateWallet(affiliate.affiliateId);
    if (wallet.availableBalance < wallet.minimumPayoutAmount) {
      return {
        success: false,
        error: `Insufficient available balance. Minimum payout is ₦${wallet.minimumPayoutAmount.toLocaleString()} NGN (Current available: ₦${wallet.availableBalance.toLocaleString()} NGN).`,
      };
    }

    // Authoritative amount calculation (Never trust client amount blindly)
    if (requestedAmount !== undefined && (!Number.isFinite(requestedAmount) || requestedAmount <= 0)) {
      return { success: false, error: 'Enter a valid positive withdrawal amount.' };
    }
    if (requestedAmount !== undefined && Math.floor(requestedAmount) !== Math.floor(wallet.availableBalance)) {
      return {
        success: false,
        error: 'Affiliate withdrawals currently process the full available balance per request. Use the Max Available amount.',
      };
    }
    const amount = Math.floor(wallet.availableBalance);

    if (amount < wallet.minimumPayoutAmount) {
      return {
        success: false,
        error: `Withdrawal amount must meet the minimum threshold of ₦${wallet.minimumPayoutAmount.toLocaleString()} NGN.`,
      };
    }

    const payoutId = `pay-req-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const payout: PayoutRequest = {
      payoutId,
      affiliateId: affiliate.affiliateId,
      affiliateCode: affiliate.affiliateCode,
      amount,
      currency: 'NGN',
      payoutMethod: 'BANK_TRANSFER',
      accountDetails: {
        bankName: affiliate.payoutProfile.bankName,
        bankCode: affiliate.payoutProfile.bankCode,
        accountNumberMasked: `******${affiliate.payoutProfile.accountNumber.slice(-4)}`,
        accountName: affiliate.payoutProfile.accountName,
      },
      status: 'REQUESTED',
      provider: 'MANUAL',
      requestedDate: new Date().toISOString(),
    };

    this.payouts.set(payoutId, payout);

    if (db) {
      try {
        await setDoc(doc(db, 'affiliatePayouts', payoutId), payout);
      } catch (error) {
        this.payouts.delete(payoutId);
        console.error('Affiliate payout request persistence failed:', error);
        return { success: false, error: 'Your payout request could not be saved. Please try again.' };
      }
    }

    // Dispatch real in-app notifications
    notificationService.dispatch({
      recipientUserId: affiliate.userId,
      type: 'PAYOUT_REQUESTED',
      category: 'PAYOUT',
      title: 'Payout Request Submitted',
      message: `Your withdrawal request for ₦${amount.toLocaleString()} NGN has been submitted for management review.`,
      relatedEntityType: 'PAYOUT',
      relatedEntityId: payoutId,
      actionUrl: '/affiliate/payout',
      priority: 'NORMAL',
      idempotencyKey: `payout_req_${payoutId}`,
    }).catch(() => {});

    notificationService.dispatchToManagement({
      type: 'PAYOUT_REQUIRES_REVIEW',
      category: 'MANAGEMENT',
      title: 'Affiliate Payout Request Needs Review',
      message: `Affiliate ${affiliate.affiliateCode} requested a payout of ₦${amount.toLocaleString()} NGN.`,
      relatedEntityType: 'PAYOUT',
      relatedEntityId: payoutId,
      actionUrl: '/management/affiliate',
      priority: 'HIGH',
      idempotencyKey: `payout_mgmt_${payoutId}`,
    }).catch(() => {});

    return { success: true, payout };
  }

  public getAffiliatePayouts(affiliateId: string): PayoutRequest[] {
    const list: PayoutRequest[] = [];
    for (const p of this.payouts.values()) {
      if (p.affiliateId === affiliateId) {
        list.push(p);
      }
    }
    return list.sort((a, b) => new Date(b.requestedDate).getTime() - new Date(a.requestedDate).getTime());
  }

  // ==========================================
  // Management Operations Desk
  // ==========================================

  public getAllApplications(userRole: string): AffiliateApplication[] {
    if (!['ADMIN', 'SUPER_ADMIN', 'MODERATOR'].includes(userRole)) {
      throw new Error('Forbidden: Management role required.');
    }
    return Array.from(this.applications.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public getAllAffiliates(userRole: string): AffiliateProfile[] {
    if (!['ADMIN', 'SUPER_ADMIN', 'MODERATOR'].includes(userRole)) {
      throw new Error('Forbidden: Management role required.');
    }
    return Array.from(this.affiliates.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public async setAffiliateStatus(
    affiliateId: string,
    status: AffiliateStatus,
    userRole: string
  ): Promise<AffiliateProfile> {
    await this.initialize();
    if (!['ADMIN', 'SUPER_ADMIN', 'MODERATOR'].includes(userRole)) {
      throw new Error('Forbidden: Management role required.');
    }
    if (!['APPROVED', 'SUSPENDED', 'REJECTED'].includes(status)) {
      throw new Error('Invalid affiliate status.');
    }

    const aff = this.affiliates.get(affiliateId);
    if (!aff) throw new Error('Affiliate not found.');

    const updatedAt = new Date().toISOString();
    if (!db) throw new Error('Affiliate profile storage is unavailable.');
    await updateDoc(doc(db, 'affiliateProfiles', aff.affiliateId), {
      status,
      updatedAt,
    });
    aff.status = status;
    aff.updatedAt = updatedAt;
    return aff;
  }

  public getAllCommissions(userRole: string): CommissionRecord[] {
    if (!['ADMIN', 'SUPER_ADMIN', 'FINANCE'].includes(userRole)) {
      throw new Error('Forbidden: Management role required.');
    }
    return Array.from(this.commissions.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public getAllPayouts(userRole: string): PayoutRequest[] {
    if (!['ADMIN', 'SUPER_ADMIN', 'FINANCE'].includes(userRole)) {
      throw new Error('Forbidden: Management role required.');
    }
    return Array.from(this.payouts.values()).sort(
      (a, b) => new Date(b.requestedDate).getTime() - new Date(a.requestedDate).getTime()
    );
  }

  public async reviewPayout(params: {
    payoutId: string;
    status: PayoutStatus;
    providerReference?: string;
    failureReason?: string;
    internalNotes?: string;
    userRole: string;
  }): Promise<PayoutRequest> {
    await this.initialize();
    if (!['ADMIN', 'SUPER_ADMIN', 'FINANCE'].includes(params.userRole)) {
      throw new Error('Forbidden: Management role required.');
    }
    if (!['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(params.status)) {
      throw new Error('Invalid payout status.');
    }

    const payout = this.payouts.get(params.payoutId);
    if (!payout) throw new Error('Payout request not found.');
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(payout.status)) {
      if (payout.status === params.status) return payout;
      throw new Error('A finalized payout cannot be changed to another status.');
    }
    if (params.status === 'COMPLETED' && !String(params.providerReference || payout.providerReference || '').trim()) {
      throw new Error('A bank transfer reference is required before marking a payout completed.');
    }

    const affiliate = this.affiliates.get(payout.affiliateId);
    if (!affiliate) throw new Error('The affiliate profile for this payout could not be found.');
    const now = new Date().toISOString();
    const next: PayoutRequest = {
      ...payout,
      status: params.status,
      providerReference: String(params.providerReference || payout.providerReference || '').trim() || undefined,
      failureReason: params.failureReason,
      internalNotes: params.internalNotes,
      processedDate: params.status === 'PROCESSING' ? now : payout.processedDate,
      completedDate: params.status === 'COMPLETED' ? now : payout.completedDate,
    };

    if (params.status === 'COMPLETED') {
      // A completed bank transfer must debit the affiliate's available wallet balance.
      const wallet = await walletService.getOrCreateWallet(
        affiliate.userId,
        'AFFILIATE',
        'AFFILIATE_EARNINGS',
        affiliate.fullName || 'Nexovira Affiliate'
      );
      const debit = await walletService.postLedgerEntry({
        walletId: wallet.walletId,
        entryType: 'PAYOUT',
        direction: 'DEBIT',
        balanceCategory: 'AVAILABLE',
        amount: payout.amount,
        sourceType: 'PAYOUT_COMPLETED',
        sourceReferenceId: payout.payoutId,
        description: `Affiliate bank payout completed: ${payout.payoutId}`,
        actorId: params.userRole,
        idempotencyKey: `affiliate_payout_completed_${payout.payoutId}`,
        metadata: { providerReference: next.providerReference, bankName: payout.accountDetails.bankName },
      });
      if (!debit.success) {
        throw new Error(debit.error || 'The affiliate wallet could not be debited for this payout.');
      }

      // Keep the commission ledger in sync with the completed full-balance withdrawal.
      for (const commission of this.commissions.values()) {
        if (commission.affiliateId !== payout.affiliateId || commission.status !== 'AVAILABLE') continue;
        const paidDate = now;
        if (!db) throw new Error('Affiliate commission storage is unavailable.');
        await updateDoc(doc(db, 'affiliateCommissions', commission.commissionId), {
          status: 'PAID',
          paidDate,
        });
        commission.status = 'PAID';
        commission.paidDate = paidDate;
      }
    }

    if (!db) throw new Error('Affiliate payout storage is unavailable.');
    await updateDoc(doc(db, 'affiliatePayouts', payout.payoutId), {
      status: next.status,
      providerReference: next.providerReference,
      processedDate: next.processedDate,
      completedDate: next.completedDate,
      failureReason: next.failureReason,
      internalNotes: next.internalNotes,
    });
    Object.assign(payout, next);

    if (params.status === 'COMPLETED') {
      notificationService.dispatch({
        recipientUserId: affiliate.userId,
        type: 'PAYOUT_COMPLETED',
        category: 'PAYOUT',
        title: 'Payout Completed',
        message: `Your withdrawal of ₦${payout.amount.toLocaleString()} NGN has been marked completed. Transfer reference: ${payout.providerReference}.`,
        relatedEntityType: 'PAYOUT',
        relatedEntityId: payout.payoutId,
        actionUrl: '/affiliate/wallet',
        priority: 'HIGH',
        idempotencyKey: `payout_done_${payout.payoutId}`,
      }).catch(() => {});
    } else if (params.status === 'FAILED' || params.status === 'CANCELLED') {
      notificationService.dispatch({
        recipientUserId: affiliate.userId,
        type: 'PAYOUT_FAILED',
        category: 'PAYOUT',
        title: 'Payout Request Not Completed',
        message: `Your withdrawal request for ₦${payout.amount.toLocaleString()} NGN was not completed. Reason: ${payout.failureReason || 'Please contact Nexovira support for details'}.`,
        relatedEntityType: 'PAYOUT',
        relatedEntityId: payout.payoutId,
        actionUrl: '/affiliate/payout',
        priority: 'HIGH',
        idempotencyKey: `payout_failed_${payout.payoutId}`,
      }).catch(() => {});
    }

    return payout;
  }
}

export const affiliateService = new AffiliateService();
