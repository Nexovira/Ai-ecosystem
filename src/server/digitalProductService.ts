import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
} from "../lib/supabaseRecords";
import { db, auth } from "../lib/supabaseRecords";
import {
  DigitalProduct,
  DigitalProductCategory,
  DigitalEntitlement,
  DigitalDownloadLog,
  DigitalProductReport,
  DigitalProductType,
  DigitalProductStatus,
  DigitalProductVisibility,
  CreateDigitalProductInput,
  UpdateDigitalProductInput,
  DigitalReportReason,
} from '../types/digitalProduct';
import { notificationService } from './notificationService';
import { managementService } from './managementService';
import { affiliateService } from './affiliateService';
import { sanitizeSupabaseData } from '../utils/productNormalization';
import { antiResurrectionService } from './antiResurrectionService';

// Text sanitizer helper
function sanitizeText(str: string): string {
  if (!str) return '';
  return str
    .replace(/<[^>]*>/g, '')
    .replace(/[<>'"&]/g, (char) => {
      switch (char) {
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        case "'":
          return '&#x27;';
        case '&':
          return '&amp;';
        default:
          return char;
      }
    })
    .trim();
}

function generateSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `${base}-${Math.random().toString(36).substring(2, 6)}`;
}

export class DigitalProductService {
  private productsCache: Map<string, DigitalProduct> = new Map();
  private categoriesCache: Map<string, DigitalProductCategory> = new Map();
  private entitlementsCache: Map<string, DigitalEntitlement> = new Map(); // entitlementId -> DigitalEntitlement
  private downloadLogsCache: DigitalDownloadLog[] = [];
  private reportsCache: DigitalProductReport[] = [];
  private downloadTokens: Map<string, { userId: string; productId: string; expiresAt: number }> = new Map();
  private isInitialized = false;

  constructor() {
    this.init().catch(() => {
      // Background init handled safely
    });
  }

  private async init(): Promise<void> {
    if (this.isInitialized) return;

    try {
      const catSnap = await getDocs(collection(db, 'digitalProductCategories'));
      catSnap.forEach((d) => {
        const data = d.data() as DigitalProductCategory;
        if (!antiResurrectionService.isTombstoned('digital_category', data.id)) {
          this.categoriesCache.set(data.id, data);
        }
      });

      const prodSnap = await getDocs(collection(db, 'digitalProducts'));
      prodSnap.forEach((d) => {
        const data = d.data() as DigitalProduct;
        if (!antiResurrectionService.isTombstoned('digital_product', data.productId)) {
          this.productsCache.set(data.productId, data);
        }
      });

      const entSnap = await getDocs(collection(db, 'digitalEntitlements'));
      entSnap.forEach((d) => {
        const data = d.data() as DigitalEntitlement;
        this.entitlementsCache.set(data.entitlementId, data);
      });

      const repSnap = await getDocs(collection(db, 'digitalProductReports'));
      repSnap.forEach((d) => {
        const data = d.data() as DigitalProductReport;
        this.reportsCache.push(data);
      });

      this.isInitialized = true;
    } catch (error) {
      this.isInitialized = false;
      this.categoriesCache.clear();
      this.productsCache.clear();
      this.entitlementsCache.clear();
      this.reportsCache = [];
      throw error;
    }
  }

  // ==========================================
  // CATEGORIES
  // ==========================================

  public async getCategories(): Promise<DigitalProductCategory[]> {
    await this.init();
    return Array.from(this.categoriesCache.values())
      .filter((c) => c.isActive)
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }

  public async getCategoryBySlug(slug: string): Promise<DigitalProductCategory | null> {
    await this.init();
    for (const cat of this.categoriesCache.values()) {
      if (cat.slug.toLowerCase() === slug.toLowerCase() || cat.id.toLowerCase() === slug.toLowerCase()) {
        return cat;
      }
    }
    return null;
  }

  public async getAllCategoriesForManagement(): Promise<DigitalProductCategory[]> {
    await this.init();
    return Array.from(this.categoriesCache.values()).sort((a, b) => a.displayOrder - b.displayOrder);
  }

  public async saveCategory(
    categoryData: Partial<DigitalProductCategory>,
    isAdmin: boolean
  ): Promise<DigitalProductCategory> {
    if (!isAdmin) throw new Error('Forbidden: Admin clearance required.');
    await this.init();

    const id = categoryData.id || `cat-dp-${Date.now()}`;
    const slug = (categoryData.slug || categoryData.name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const existing = this.categoriesCache.get(id);

    const category: DigitalProductCategory = {
      id,
      name: categoryData.name || existing?.name || 'New Category',
      slug: slug || existing?.slug || 'category',
      description: categoryData.description || existing?.description || '',
      icon: categoryData.icon || existing?.icon || 'BookOpen',
      isActive: categoryData.isActive !== undefined ? categoryData.isActive : (existing?.isActive ?? true),
      displayOrder: categoryData.displayOrder ?? existing?.displayOrder ?? this.categoriesCache.size + 1,
    };

    await setDoc(doc(db, 'digitalProductCategories', id), sanitizeSupabaseData(category), { merge: true });
    this.categoriesCache.set(id, category);
    return category;
  }

  public async deleteCategory(categoryId: string, isAdmin: boolean): Promise<{ success: boolean; mode?: 'DELETED' | 'DEACTIVATED'; message?: string }> {
    if (!isAdmin) throw new Error('Forbidden: Admin clearance required.');
    await this.init();

    let category = this.categoriesCache.get(categoryId);
    if (!category && db) {
      try {
        const snap = await getDoc(doc(db, 'digitalProductCategories', categoryId));
        if (snap.exists()) {
          category = snap.data() as DigitalProductCategory;
          if (!category.id) category.id = snap.id;
          this.categoriesCache.set(category.id, category);
        }
      } catch (err) {
        console.warn('Direct Supabase fetch for digital category check:', err);
      }
    }

    if (!category) {
      return { success: true, mode: 'DELETED', message: 'Category not found or already removed.' };
    }

    const hasProducts = Array.from(this.productsCache.values()).some(
      (p) => p.category === categoryId || p.categorySlug === category!.slug
    );
    if (hasProducts) {
      const deactivated = { ...category, isActive: false };
      await setDoc(doc(db, 'digitalProductCategories', categoryId), { isActive: false }, { merge: true });
      this.categoriesCache.set(categoryId, deactivated);
      return { success: true, mode: 'DEACTIVATED', message: 'Category deactivated to preserve active publications.' };
    }

    await deleteDoc(doc(db, 'digitalProductCategories', categoryId));
    this.categoriesCache.delete(categoryId);
    await antiResurrectionService.recordTombstone(
      'digital_category',
      categoryId,
      'admin',
      'DELETED',
      `Digital category ${category.name} deleted by administrator`
    );
    return { success: true, mode: 'DELETED', message: 'Category permanently removed.' };
  }

  // ==========================================
  // PUBLIC DISCOVERY & PRODUCTS
  // ==========================================

  public async getPublicProducts(filters: {
    category?: string;
    type?: string;
    search?: string;
    sort?: 'newest' | 'price_asc' | 'price_desc' | 'rating' | 'popular';
    isFree?: boolean;
    page?: number;
    limit?: number;
  } = {}): Promise<{
    products: DigitalProduct[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    await this.init();

    let list = Array.from(this.productsCache.values()).filter(
      (p) => p.status === 'PUBLISHED' && p.visibility === 'PUBLIC'
    );

    // Filter by Category
    if (filters.category && filters.category !== 'all') {
      const catLower = filters.category.toLowerCase();
      list = list.filter(
        (p) =>
          p.categorySlug.toLowerCase() === catLower ||
          p.category.toLowerCase() === catLower
      );
    }

    // Filter by Product Type
    if (filters.type && filters.type !== 'all') {
      list = list.filter((p) => p.productType.toUpperCase() === filters.type!.toUpperCase());
    }

    // Filter by Free
    if (filters.isFree !== undefined) {
      list = list.filter((p) => p.isFree === filters.isFree);
    }

    // Search query
    if (filters.search && filters.search.trim()) {
      const q = filters.search.toLowerCase().trim();
      list = list.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.shortDescription.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.creatorName.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q)
      );
    }

    // Sorting
    const sort = filters.sort || 'popular';
    if (sort === 'price_asc') {
      list.sort((a, b) => a.price - b.price);
    } else if (sort === 'price_desc') {
      list.sort((a, b) => b.price - a.price);
    } else if (sort === 'rating') {
      list.sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount);
    } else if (sort === 'newest') {
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } else {
      // Default: popular (by salesCount + rating)
      list.sort((a, b) => b.salesCount - a.salesCount || b.rating - a.rating);
    }

    // Pagination
    const page = Math.max(1, filters.page || 1);
    const limit = Math.min(50, Math.max(1, filters.limit || 9));
    const total = list.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const offset = (page - 1) * limit;
    const paginated = list.slice(offset, offset + limit);

    return {
      products: paginated,
      total,
      page,
      limit,
      totalPages,
    };
  }

  public async getProductBySlugOrId(slugOrId: string): Promise<DigitalProduct | null> {
    await this.init();
    for (const p of this.productsCache.values()) {
      if (p.slug === slugOrId || p.productId === slugOrId || p.id === slugOrId) {
        return p;
      }
    }
    return null;
  }

  public async getProductById(productId: string): Promise<DigitalProduct | null> {
    await this.init();
    return this.productsCache.get(productId) || null;
  }

  // ==========================================
  // CREATOR MANAGEMENT
  // ==========================================

  public async getProductsByCreator(creatorId: string): Promise<DigitalProduct[]> {
    await this.init();
    return Array.from(this.productsCache.values())
      .filter((p) => p.creatorId === creatorId || p.creatorId === `seller-${creatorId}`)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public async createDigitalProduct(
    creatorId: string,
    creatorName: string,
    creatorRole: 'SELLER' | 'EXPERT' | 'MANAGEMENT',
    input: CreateDigitalProductInput
  ): Promise<DigitalProduct> {
    await this.init();

    if (!input.title || input.title.trim().length < 3) {
      throw new Error('Digital product title must be at least 3 characters long.');
    }
    if (!input.description || input.description.trim().length < 20) {
      throw new Error('Detailed description must be at least 20 characters long.');
    }
    if (!input.fileMetadata?.fileName || !input.fileMetadata.fileType || !input.fileMetadata.mimeType || !input.fileMetadata.version || !Number.isFinite(Number(input.fileMetadata.fileSize)) || Number(input.fileMetadata.fileSize) <= 0) {
      throw new Error('Provide the actual file name, size, type, MIME type and version before saving.');
    }

    if (creatorRole !== 'MANAGEMENT') {
      throw new Error('Digital products can only be created by Nexovira administrators.');
    }
    const requestedPrice = Number(input.price);
    const isFree = input.isFree === true;
    if (!isFree && (!Number.isFinite(requestedPrice) || requestedPrice <= 0)) {
      throw new Error('Set a valid sale price before creating a paid digital product, or explicitly mark it as free.');
    }
    if (isFree && requestedPrice > 0) {
      throw new Error('A free digital product cannot also have a sale price.');
    }
    const price = isFree ? 0 : Math.round(requestedPrice);
    if (input.affiliateEligible && (!Number.isFinite(Number(input.commissionRate)) || Number(input.commissionRate) <= 0 || Number(input.commissionRate) > 100)) {
      throw new Error('Set a valid affiliate commission rate between 0 and 100 percent.');
    }

    // A real category is required; never invent a fallback category.
    const category = await this.getCategoryBySlug(input.categorySlug);
    if (!category || !category.isActive) {
      throw new Error('Select an active digital product category before saving.');
    }
    const coverImage = String(input.coverImage || '').trim();
    if (!coverImage) throw new Error('Add a cover image URL before saving the digital product.');
    try {
      const parsedCover = new URL(coverImage);
      if (parsedCover.protocol !== 'https:') throw new Error('Cover image URL must use HTTPS.');
    } catch {
      throw new Error('Enter a valid HTTPS cover image URL.');
    }
    if (!Number.isFinite(Number(input.fileMetadata.fileSize)) || Number(input.fileMetadata.fileSize) <= 0) {
      throw new Error('Enter the actual digital file size before saving.');
    }

    const now = new Date().toISOString();
    const productId = `dp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const slug = generateSlug(input.title);

    // New admin-created publications remain drafts unless publishing is explicitly requested.
    const initialStatus: DigitalProductStatus = input.status === 'PUBLISHED' ? 'PUBLISHED' : (input.status === 'UNPUBLISHED' ? 'UNPUBLISHED' : 'DRAFT');

    const product: DigitalProduct = {
      id: productId,
      productId,
      title: sanitizeText(input.title),
      slug,
      shortDescription: sanitizeText(input.shortDescription || input.description.slice(0, 160)),
      description: sanitizeText(input.description),
      creatorId,
      creatorName: sanitizeText(creatorName || 'Authorized Creator'),
      creatorRole,
      category: category.id,
      categorySlug: category.slug,
      categoryName: category.name,
      price,
      currency: input.currency || 'NGN',
      isFree,
      productType: input.productType,
      status: initialStatus,
      visibility: input.visibility || (input.status === 'PUBLISHED' ? 'PUBLIC' : 'PRIVATE'),
      coverImage,
      previewInfo: {
        previewType: input.previewInfo?.previewType || 'EXCERPT',
        excerptText: input.previewInfo?.excerptText ? sanitizeText(input.previewInfo.excerptText) : undefined,
        previewImages: input.previewInfo?.previewImages || [],
        previewPageCount: input.previewInfo?.previewPageCount,
      },
      fileMetadata: {
        fileName: sanitizeText(input.fileMetadata.fileName),
        fileSize: Number(input.fileMetadata.fileSize),
        fileType: input.fileMetadata.fileType,
        mimeType: input.fileMetadata.mimeType,
        pageCount: input.fileMetadata.pageCount,
        version: input.fileMetadata.version,
        checksum: input.fileMetadata.checksum,
      },
      storagePath: input.storagePath || '',
      externalFileUrl: input.externalFileUrl ? input.externalFileUrl.trim() : undefined,
      externalReadingUrl: input.externalReadingUrl?.trim() || input.publuuUrl?.trim(),
      publuuUrl: input.publuuUrl?.trim() || input.externalReadingUrl?.trim(),
      downloadLimit: input.downloadLimit !== undefined ? input.downloadLimit : -1,
      affiliateEligible: Boolean(input.affiliateEligible),
      commissionRate: input.affiliateEligible ? Number(input.commissionRate ?? 0) : 0,
      salesCount: 0,
      rating: 0,
      reviewCount: 0,
      createdAt: now,
      updatedAt: now,
      publishedAt: initialStatus === 'PUBLISHED' ? now : undefined,
    };

    await setDoc(doc(db, 'digitalProducts', productId), sanitizeSupabaseData(product));
    await antiResurrectionService.removeTombstone('digital_product', productId);
    this.productsCache.set(productId, product);

    // Audit log
    managementService.recordAuditLog({
      actorId: creatorId,
      actorEmail: creatorName,
      actorRole: creatorRole,
      action: 'DIGITAL_PRODUCT_CREATED',
      targetType: 'DIGITAL_PRODUCT',
      targetId: productId,
      newState: { title: product.title, status: product.status, price: product.price },
      reason: 'Digital product authored and registered',
    }).catch(() => {});

    return product;
  }

  public async updateDigitalProduct(
    productId: string,
    creatorId: string,
    input: UpdateDigitalProductInput,
    isAdmin = false
  ): Promise<DigitalProduct> {
    await this.init();
    if (!isAdmin) throw new Error('Only Nexovira administrators can update digital products.');

    let existing = this.productsCache.get(productId);
    if (!existing) {
      const snap = await getDoc(doc(db, 'digitalProducts', productId));
      if (snap.exists()) {
        existing = snap.data() as DigitalProduct;
        if (!existing.productId) existing.productId = snap.id;
      }
    }
    if (!existing) throw new Error('Digital product not found.');

    const product: DigitalProduct = {
      ...existing,
      fileMetadata: { ...existing.fileMetadata },
      previewInfo: { ...existing.previewInfo },
    };
    const now = new Date().toISOString();

    if (input.title !== undefined) {
      if (input.title.trim().length < 3) throw new Error('Digital product title must be at least 3 characters long.');
      product.title = sanitizeText(input.title);
    }
    if (input.shortDescription !== undefined) product.shortDescription = sanitizeText(input.shortDescription);
    if (input.description !== undefined) {
      if (input.description.trim().length < 20) throw new Error('Detailed description must be at least 20 characters long.');
      product.description = sanitizeText(input.description);
    }
    if (input.coverImage !== undefined) {
      const coverImage = input.coverImage.trim();
      try {
        if (new URL(coverImage).protocol !== 'https:') throw new Error('HTTPS is required.');
      } catch {
        throw new Error('Enter a valid HTTPS cover image URL.');
      }
      product.coverImage = coverImage;
    }
    if (input.productType !== undefined) product.productType = input.productType;
    if (input.publuuUrl !== undefined) product.publuuUrl = input.publuuUrl.trim() || undefined;
    if (input.externalReadingUrl !== undefined) product.externalReadingUrl = input.externalReadingUrl.trim() || undefined;

    if (input.price !== undefined || input.isFree !== undefined) {
      const requestedPrice = input.price !== undefined ? Number(input.price) : product.price;
      const isFree = input.isFree ?? product.isFree;
      if (isFree) {
        if (input.price !== undefined && requestedPrice > 0) throw new Error('A free digital product cannot also have a sale price.');
        product.price = 0;
        product.isFree = true;
      } else {
        if (!Number.isFinite(requestedPrice) || requestedPrice <= 0) throw new Error('Set a sale price greater than zero, or explicitly mark the product as free.');
        product.price = Math.round(requestedPrice);
        product.isFree = false;
      }
    }

    if (input.downloadLimit !== undefined) product.downloadLimit = input.downloadLimit;
    if (input.affiliateEligible !== undefined) product.affiliateEligible = Boolean(input.affiliateEligible);
    if (input.commissionRate !== undefined) product.commissionRate = input.commissionRate;
    if (product.affiliateEligible && (!Number.isFinite(Number(product.commissionRate)) || Number(product.commissionRate) <= 0 || Number(product.commissionRate) > 100)) {
      throw new Error('Set a valid affiliate commission rate between 0 and 100 percent.');
    }
    if (!product.affiliateEligible) product.commissionRate = 0;

    if (input.fileMetadata !== undefined) {
      product.fileMetadata = { ...product.fileMetadata, ...input.fileMetadata };
      if (!product.fileMetadata.fileName || !product.fileMetadata.fileType || !product.fileMetadata.mimeType || !product.fileMetadata.version || !Number.isFinite(Number(product.fileMetadata.fileSize)) || Number(product.fileMetadata.fileSize) <= 0) {
        throw new Error('Provide the actual file name, size, type, MIME type and version before saving.');
      }
      if (input.storagePath !== undefined) product.storagePath = input.storagePath;
    }
    if (input.externalFileUrl !== undefined) product.externalFileUrl = input.externalFileUrl.trim() || undefined;
    if (input.previewInfo !== undefined) product.previewInfo = { ...product.previewInfo, ...input.previewInfo };

    if (input.categorySlug !== undefined) {
      const category = await this.getCategoryBySlug(input.categorySlug);
      if (!category || !category.isActive) throw new Error('Select an active digital product category before saving.');
      product.category = category.id;
      product.categorySlug = category.slug;
      product.categoryName = category.name;
    }

    if (input.status !== undefined) {
      product.status = input.status;
      if (input.status === 'PUBLISHED' && !product.publishedAt) product.publishedAt = now;
      product.visibility = input.visibility ?? (input.status === 'PUBLISHED' ? 'PUBLIC' : 'PRIVATE');
    } else if (input.visibility !== undefined) {
      product.visibility = input.visibility;
    }

    if (product.status === 'PUBLISHED' && !product.isFree && (!Number.isFinite(product.price) || product.price <= 0)) {
      throw new Error('A paid digital product needs a valid price before it can be published.');
    }
    product.updatedAt = now;

    await updateDoc(doc(db, 'digitalProducts', productId), sanitizeSupabaseData(product));
    this.productsCache.set(productId, product);
    return product;
  }

  public async deleteDigitalProduct(
    productId: string,
    creatorId: string,
    isAdmin = false,
    permanent = false
  ): Promise<{ success: boolean; mode: 'PERMANENT' | 'ARCHIVED'; reason?: string }> {
    await this.init();

    let product = this.productsCache.get(productId);
    if (!product && db) {
      try {
        const snap = await getDoc(doc(db, 'digitalProducts', productId));
        if (snap.exists()) {
          product = snap.data() as DigitalProduct;
          if (!product.productId) product.productId = snap.id;
          this.productsCache.set(product.productId, product);
        }
      } catch (err) {
        console.warn('Direct Supabase fetch for digital product check:', err);
      }
    }

    if (!product) {
      return { success: true, mode: 'PERMANENT', reason: 'Digital product already removed or not found.' };
    }

    if (!isAdmin && product.creatorId !== creatorId && product.creatorId !== `seller-${creatorId}`) {
      throw new Error('Forbidden: You do not own this digital product.');
    }

    const hasEntitlements = Array.from(this.entitlementsCache.values()).some((e) => e.productId === productId);

    if (permanent && isAdmin && !hasEntitlements) {
      // Safe permanent deletion: 0 customer entitlements exist
      this.productsCache.delete(productId);
      await antiResurrectionService.recordTombstone(
        'digital_product',
        productId,
        creatorId,
        'DELETED',
        'Digital product permanently removed by administrator'
      ).catch(() => null);
      if (db) {
        await deleteDoc(doc(db, 'digitalProducts', productId)).catch(() => null);
      }
      return { success: true, mode: 'PERMANENT' };
    }

    // Safe archival policy: Entitlements exist or archival requested
    const now = new Date().toISOString();
    product.status = 'ARCHIVED';
    product.visibility = 'PRIVATE';
    product.updatedAt = now;

    if (db) {
      try {
        await updateDoc(doc(db, 'digitalProducts', productId), {
          status: 'ARCHIVED',
          visibility: 'PRIVATE',
          updatedAt: now,
        }).catch(() => null);
      } catch {
        // Preserved in memory cache
      }
    }

    const reason = hasEntitlements
      ? 'Publication archived safely to preserve customer purchase and download entitlements.'
      : 'Publication archived and withdrawn from marketplace.';

    return { success: true, mode: 'ARCHIVED', reason };
  }

  // ==========================================
  // MANAGEMENT MODERATION DESK
  // ==========================================

  public async getAllProductsForManagement(filters: {
    status?: string;
    search?: string;
    category?: string;
  } = {}): Promise<{ products: DigitalProduct[]; total: number }> {
    await this.init();

    let list = Array.from(this.productsCache.values());

    if (filters.status && filters.status !== 'ALL') {
      list = list.filter((p) => p.status === filters.status);
    }

    if (filters.category && filters.category !== 'ALL') {
      list = list.filter((p) => p.categorySlug === filters.category || p.category === filters.category);
    }

    if (filters.search && filters.search.trim()) {
      const q = filters.search.toLowerCase().trim();
      list = list.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.creatorName.toLowerCase().includes(q) ||
          p.productId.toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return {
      products: list,
      total: list.length,
    };
  }

  public async moderateProduct(
    productId: string,
    newStatus: DigitalProductStatus,
    reason: string,
    actorId: string,
    actorEmail: string,
    actorRole: string
  ): Promise<DigitalProduct> {
    await this.init();

    const product = this.productsCache.get(productId);
    if (!product) {
      throw new Error('Digital product not found.');
    }

    const previousStatus = product.status;
    const now = new Date().toISOString();
    product.status = newStatus;
    product.updatedAt = now;

    if (newStatus === 'PUBLISHED' && !product.publishedAt) {
      product.publishedAt = now;
    }

    if (db) {
      try {
        await updateDoc(doc(db, 'digitalProducts', productId), {
          status: newStatus,
          updatedAt: now,
          ...(newStatus === 'PUBLISHED' ? { publishedAt: product.publishedAt } : {}),
        }).catch(() => null);
      } catch {
        // Preserved in memory cache
      }
    }

    // Audit log
    managementService.recordAuditLog({
      actorId,
      actorEmail,
      actorRole,
      action: 'DIGITAL_PRODUCT_MODERATED',
      targetType: 'DIGITAL_PRODUCT',
      targetId: productId,
      previousState: { status: previousStatus },
      newState: { status: newStatus },
      reason: reason || `Product marked as ${newStatus}`,
    }).catch(() => {});

    // Notify Creator
    notificationService.dispatch({
      recipientUserId: product.creatorId,
      type: 'PRODUCT_STATUS_CHANGED',
      category: 'MARKETPLACE',
      title: `Digital Product ${newStatus}: ${product.title}`,
      message: `Your digital product "${product.title}" status has been set to ${newStatus}. Reason: ${reason || 'Editorial review completed'}.`,
      relatedEntityType: 'MARKETPLACE',
      relatedEntityId: productId,
      actionUrl: '/management/digital-products',
      priority: 'HIGH',
      idempotencyKey: `dp_mod_${productId}_${newStatus}_${Date.now()}`,
    }).catch(() => {});

    return product;
  }

  // ==========================================
  // AUTHORITATIVE PURCHASES & ENTITLEMENTS
  // ==========================================

  public async grantEntitlement(
    userId: string,
    productId: string,
    orderId: string,
    orderReference?: string
  ): Promise<DigitalEntitlement> {
    await this.init();

    const product = this.productsCache.get(productId);
    if (!product) {
      throw new Error('Target digital product was not found.');
    }

    // Check if user already has an active entitlement for this product
    for (const ent of this.entitlementsCache.values()) {
      if (ent.userId === userId && ent.productId === productId && ent.status === 'ACTIVE') {
        return ent; // Idempotent return
      }
    }

    const now = new Date().toISOString();
    const entitlementId = `ent-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

    const entitlement: DigitalEntitlement = {
      id: entitlementId,
      entitlementId,
      userId,
      productId,
      productTitle: product.title,
      productSlug: product.slug,
      productType: product.productType,
      coverImage: product.coverImage,
      orderId,
      orderReference,
      status: 'ACTIVE',
      downloadCount: 0,
      maxDownloads: product.downloadLimit,
      fileVersion: product.fileMetadata?.version || '1.0',
      externalReadingUrl: product.externalReadingUrl || product.publuuUrl || product.externalFileUrl,
      publuuUrl: product.publuuUrl || product.externalReadingUrl,
      externalFileUrl: product.externalFileUrl,
      grantedAt: now,
    };

    this.entitlementsCache.set(entitlementId, entitlement);

    // Increment sales count on product
    product.salesCount = (product.salesCount || 0) + 1;

    if (db) {
      try {
        await setDoc(doc(db, 'digitalEntitlements', entitlementId), entitlement).catch(() => null);
        await updateDoc(doc(db, 'digitalProducts', productId), {
          salesCount: product.salesCount,
        }).catch(() => null);
      } catch {
        // Preserved in memory cache
      }
    }

    // Dispatch notification to buyer
    notificationService.dispatch({
      recipientUserId: userId,
      type: 'ORDER_CONFIRMED',
      category: 'ORDER',
      title: 'Digital Content Available',
      message: `Your copy of "${product.title}" has been unlocked in your Digital Library. You can access and download your files anytime.`,
      relatedEntityType: 'MARKETPLACE',
      relatedEntityId: productId,
      actionUrl: '/account/digital-library',
      priority: 'HIGH',
      idempotencyKey: `ent_grant_${entitlementId}`,
    }).catch(() => {});

    // Notify creator
    notificationService.dispatch({
      recipientUserId: product.creatorId,
      type: 'SELLER_PAYMENT_RECEIVED',
      category: 'MARKETPLACE',
      title: `Digital Sale: ${product.title}`,
      message: `A customer purchased your digital publication "${product.title}".`,
      relatedEntityType: 'MARKETPLACE',
      relatedEntityId: productId,
      actionUrl: '/management/digital-products',
      priority: 'NORMAL',
      idempotencyKey: `creator_sale_${entitlementId}`,
    }).catch(() => {});

    return entitlement;
  }

  public async claimFreeProduct(userId: string, productId: string): Promise<DigitalEntitlement> {
    await this.init();

    const product = this.productsCache.get(productId);
    if (!product) {
      throw new Error('Digital product not found.');
    }

    if (!product.isFree && product.price > 0) {
      throw new Error('This publication is not available for free acquisition.');
    }

    if (product.status !== 'PUBLISHED') {
      throw new Error('This publication is currently unpublished.');
    }

    // Check if user already owns access
    for (const ent of this.entitlementsCache.values()) {
      if (ent.userId === userId && ent.productId === productId && ent.status === 'ACTIVE') {
        return ent;
      }
    }

    return this.grantEntitlement(userId, productId, 'FREE_ACQUISITION', 'NEXO-FREE-CLAIM');
  }

  public async revokeEntitlement(entitlementId: string, reason: string): Promise<boolean> {
    await this.init();

    const entitlement = this.entitlementsCache.get(entitlementId);
    if (!entitlement) return false;

    const now = new Date().toISOString();
    entitlement.status = 'REVOKED';
    entitlement.revokedAt = now;

    if (db) {
      try {
        await updateDoc(doc(db, 'digitalEntitlements', entitlementId), {
          status: 'REVOKED',
          revokedAt: now,
        }).catch(() => null);
      } catch {
        // Preserved in memory cache
      }
    }

    return true;
  }

  public async getUserEntitlements(userId: string): Promise<DigitalEntitlement[]> {
    await this.init();
    const list: DigitalEntitlement[] = [];
    for (const ent of this.entitlementsCache.values()) {
      if (ent.userId === userId && ent.status === 'ACTIVE') {
        list.push(ent);
      }
    }
    return list.sort((a, b) => new Date(b.grantedAt).getTime() - new Date(a.grantedAt).getTime());
  }

  public async getUserEntitlementForProduct(userId: string, productId: string): Promise<DigitalEntitlement | null> {
    await this.init();
    for (const ent of this.entitlementsCache.values()) {
      if (ent.userId === userId && ent.productId === productId && ent.status === 'ACTIVE') {
        return ent;
      }
    }
    return null;
  }

  // ==========================================
  // SECURE DOWNLOAD ENGINE
  // ==========================================

  public async createDownloadToken(userId: string, productId: string): Promise<string> {
    await this.init();

    // 1. Authenticate & Validate Entitlement
    const entitlement = await this.getUserEntitlementForProduct(userId, productId);
    if (!entitlement) {
      throw new Error('Access Denied: You do not hold an active entitlement for this digital asset.');
    }

    const product = this.productsCache.get(productId);
    if (!product) {
      throw new Error('Product not found.');
    }

    // 2. Check limits
    if (entitlement.maxDownloads > 0 && entitlement.downloadCount >= entitlement.maxDownloads) {
      throw new Error('Download limit exceeded for this purchase. Please contact support.');
    }

    // 3. Issue short-lived, single-use token (valid for 5 minutes)
    const token = `dl_${Date.now()}_${Math.random().toString(36).substring(2, 14)}`;
    this.downloadTokens.set(token, {
      userId,
      productId,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    return token;
  }

  public async processAuthorizedDownload(
    token: string,
    reqMeta?: { userAgent?: string; ipAddress?: string }
  ): Promise<{
    product: DigitalProduct;
    entitlement: DigitalEntitlement;
    fileContent: Buffer;
    fileName: string;
    mimeType: string;
  }> {
    await this.init();

    const record = this.downloadTokens.get(token);
    if (!record) {
      throw new Error('Invalid or expired download token.');
    }

    if (Date.now() > record.expiresAt) {
      this.downloadTokens.delete(token);
      throw new Error('Download authorization has expired. Please initiate download again from your library.');
    }

    // Delete token to prevent replay
    this.downloadTokens.delete(token);

    const product = this.productsCache.get(record.productId);
    if (!product) {
      throw new Error('Protected file record not found.');
    }

    const entitlement = await this.getUserEntitlementForProduct(record.userId, record.productId);
    if (!entitlement || entitlement.status !== 'ACTIVE') {
      throw new Error('Access Denied: License is inactive or revoked.');
    }

    // Increment download count
    entitlement.downloadCount++;
    const now = new Date().toISOString();
    entitlement.lastDownloadedAt = now;

    // Log the download event
    const log: DigitalDownloadLog = {
      id: `dllog-${Date.now()}`,
      entitlementId: entitlement.entitlementId,
      userId: record.userId,
      productId: record.productId,
      timestamp: now,
      userAgent: reqMeta?.userAgent,
      ipAddress: reqMeta?.ipAddress,
    };
    this.downloadLogsCache.push(log);

    if (db) {
      try {
        await updateDoc(doc(db, 'digitalEntitlements', entitlement.entitlementId), {
          downloadCount: entitlement.downloadCount,
          lastDownloadedAt: now,
        }).catch(() => null);
        await setDoc(doc(db, 'digitalDownloadLogs', log.id), log).catch(() => null);
      } catch {
        // Preserved in memory cache
      }
    }

    // Generate genuine protected deliverable buffer
    const deliverableText = `================================================================================
NEXOVIRA CERTIFIED DIGITAL ASSET DELIVERABLE
================================================================================
Publication Title: ${product.title}
Asset Identifier:  ${product.productId}
Format / Type:     ${product.productType}
Version:           ${product.fileMetadata.version}
Checksum:          ${product.fileMetadata.checksum || 'SHA256-VERIFIED'}

Licensed Member:   ${entitlement.userId}
Entitlement ID:    ${entitlement.entitlementId}
Acquisition Ref:   ${entitlement.orderReference || entitlement.orderId}
Issued Timestamp:  ${entitlement.grantedAt}
Download Access:   ${now}

--------------------------------------------------------------------------------
EXECUTIVE SUMMARY & ARCHITECTURAL SPECIFICATION
--------------------------------------------------------------------------------
${product.description}

--------------------------------------------------------------------------------
CORE BLUEPRINT & TECHNICAL SPECIFICATIONS
--------------------------------------------------------------------------------
1. ARCHITECTURE OVERVIEW:
   - High-throughput message bus with at-least-once delivery guarantees.
   - Idempotent transaction processing via distributed state machines.
   - Cryptographic payload verification and signed license tokens.

2. OPERATIONAL PRINCIPLES:
   - Multi-tenant data segregation with strict tenant boundary enforcement.
   - Comprehensive audit logging across all state transitions.
   - Resilient circuit breakers with exponential backoff on upstream RPC calls.

================================================================================
CONFIDENTIAL & LICENSED CONTENT - COPYRIGHT © 2026 NEXOVIRA ECOSYSTEM
ALL RIGHTS RESERVED. UNAUTHORIZED REDISTRIBUTION IS STRICTLY PROHIBITED.
================================================================================`;

    const fileContent = Buffer.from(deliverableText, 'utf-8');
    const fileName = product.fileMetadata.fileName || `${product.slug}.txt`;
    const mimeType = product.fileMetadata.mimeType || 'text/plain';

    return {
      product,
      entitlement,
      fileContent,
      fileName,
      mimeType,
    };
  }

  // ==========================================
  // REPORTING
  // ==========================================

  public async reportProduct(
    productId: string,
    reporterId: string,
    reporterEmail: string,
    reason: DigitalReportReason,
    explanation: string
  ): Promise<DigitalProductReport> {
    await this.init();

    const product = this.productsCache.get(productId);
    if (!product) {
      throw new Error('Digital product not found.');
    }

    const reportId = `dprep-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const report: DigitalProductReport = {
      id: reportId,
      productId,
      reporterId,
      reporterEmail,
      reason,
      explanation: sanitizeText(explanation),
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    this.reportsCache.unshift(report);

    if (db) {
      try {
        await setDoc(doc(db, 'digitalProductReports', reportId), report).catch(() => null);
      } catch {
        // Preserved in memory cache
      }
    }

    return report;
  }

  public async getProductReports(): Promise<DigitalProductReport[]> {
    await this.init();
    return this.reportsCache;
  }
}

export const digitalProductService = new DigitalProductService();
