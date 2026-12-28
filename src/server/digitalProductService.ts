import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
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
    const snapshot = await getDocs(collection(db, 'digitalProductCategories'));
    return snapshot.docs
      .map((entry) => ({ ...(entry.data() as DigitalProductCategory), id: (entry.data() as DigitalProductCategory).id || entry.id }))
      .filter((category) => !antiResurrectionService.isTombstoned('digital_category', category.id))
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }

  /**
   * Read the current authoritative digital catalogue for management and analytics.
   * Supabase RLS determines which rows the caller may see; this deliberately avoids
   * the startup cache, which may have been populated by an anonymous request.
   */
  public async getAllProductsForManagement(filters: {
    status?: string;
    search?: string;
    category?: string;
  } = {}): Promise<{ products: DigitalProduct[]; total: number }> {
    // Always query Supabase with the caller's JWT so admins see drafts and the public sees only RLS-approved rows.
    const snapshot = await getDocs(collection(db, 'digitalProducts'));
    let list = snapshot.docs
      .map((entry) => ({ ...(entry.data() as DigitalProduct), productId: (entry.data() as DigitalProduct).productId || entry.id }))
      .filter((product) => !antiResurrectionService.isTombstoned('digital_product', product.productId));
    if (filters.status && filters.status !== 'ALL') list = list.filter((product) => product.status === filters.status);
    if (filters.category && filters.category !== 'ALL') list = list.filter((product) => product.categorySlug === filters.category || product.category === filters.category);
    if (filters.search?.trim()) {
      const term = filters.search.toLowerCase().trim();
      list = list.filter((product) => product.title.toLowerCase().includes(term) || product.creatorName.toLowerCase().includes(term) || product.productId.toLowerCase().includes(term));
    }
    list.sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
    return { products: list, total: list.length };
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
      if ((p.slug === slugOrId || p.productId === slugOrId || p.id === slugOrId) &&
          p.status === 'PUBLISHED' && p.visibility === 'PUBLIC') {
        return p;
      }
    }
    return null;
  }

  public async getProductById(productId: string): Promise<DigitalProduct | null> {
    await this.init();
    const cached = this.productsCache.get(productId);
    if (cached) return cached;
    const snapshot = await getDoc(doc(db, 'digitalProducts', productId));
    if (!snapshot.exists()) return null;
    const product = snapshot.data() as DigitalProduct;
    if (!product.productId) product.productId = snapshot.id;
    this.productsCache.set(product.productId, product);
    return product;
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
    const readerUrl = String(input.externalReadingUrl || input.publuuUrl || '').trim();
    const directFileUrl = String(input.externalFileUrl || '').trim();
    const hasExternalAccess = Boolean(readerUrl || directFileUrl);
    if (!hasExternalAccess && (!input.fileMetadata?.fileName || !input.fileMetadata.fileType || !input.fileMetadata.mimeType || !input.fileMetadata.version || !Number.isFinite(Number(input.fileMetadata.fileSize)) || Number(input.fileMetadata.fileSize) <= 0)) {
      throw new Error('Provide a real reader URL or upload a file with complete metadata before saving.');
    }
    for (const accessUrl of [readerUrl, directFileUrl].filter(Boolean)) {
      try {
        if (new URL(accessUrl).protocol !== 'https:') throw new Error('HTTPS is required.');
      } catch {
        throw new Error('Reader and file access URLs must be valid HTTPS URLs.');
      }
    }

    if (creatorRole !== 'MANAGEMENT') {
      throw new Error('Digital products can only be created by Nexovira administrators.');
    }
    const requestedPrice = Number(input.price);
    const isFree = input.isFree === true;
    if (!isFree && Number.isFinite(requestedPrice) && requestedPrice < 0) {
      throw new Error('A digital product price cannot be negative.');
    }
    if (input.status === 'PUBLISHED' && !isFree && (!Number.isFinite(requestedPrice) || requestedPrice <= 0)) {
      throw new Error('Set a valid sale price before publishing a paid digital product, or explicitly mark it as free.');
    }
    if (isFree && Number.isFinite(requestedPrice) && requestedPrice > 0) {
      throw new Error('A free digital product cannot also have a sale price.');
    }
    const price = isFree ? 0 : (Number.isFinite(requestedPrice) && requestedPrice > 0 ? Math.round(requestedPrice) : 0);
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
        fileName: sanitizeText(input.fileMetadata?.fileName || ''),
        fileSize: Number(input.fileMetadata?.fileSize) || 0,
        fileType: input.fileMetadata?.fileType || '',
        mimeType: input.fileMetadata?.mimeType || '',
        pageCount: input.fileMetadata?.pageCount,
        version: input.fileMetadata?.version || '',
        checksum: input.fileMetadata?.checksum,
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
        if (!Number.isFinite(requestedPrice) || requestedPrice < 0) throw new Error('Enter a valid sale price.');
        if (product.status === 'PUBLISHED' && requestedPrice <= 0) throw new Error('A paid publication needs a sale price greater than zero before publishing.');
        product.price = requestedPrice > 0 ? Math.round(requestedPrice) : 0;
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
    if (!isAdmin) throw new Error('Only Nexovira administrators can remove digital products.');

    let product = this.productsCache.get(productId);
    if (!product) {
      const snap = await getDoc(doc(db, 'digitalProducts', productId));
      if (snap.exists()) {
        product = snap.data() as DigitalProduct;
        if (!product.productId) product.productId = snap.id;
      }
    }
    if (!product) {
      return { success: true, mode: 'PERMANENT', reason: 'Digital product already removed or not found.' };
    }

    const hasEntitlements = Array.from(this.entitlementsCache.values()).some((entitlement) => entitlement.productId === productId);
    if (permanent && !hasEntitlements) {
      await deleteDoc(doc(db, 'digitalProducts', productId));
      this.productsCache.delete(productId);
      await antiResurrectionService.recordTombstone(
        'digital_product',
        productId,
        creatorId,
        'DELETED',
        'Digital product permanently removed by administrator'
      );
      return { success: true, mode: 'PERMANENT' };
    }

    const now = new Date().toISOString();
    const archived: DigitalProduct = {
      ...product,
      status: 'ARCHIVED',
      visibility: 'PRIVATE',
      updatedAt: now,
    };
    await updateDoc(doc(db, 'digitalProducts', productId), {
      status: 'ARCHIVED',
      visibility: 'PRIVATE',
      updatedAt: now,
    });
    this.productsCache.set(productId, archived);

    const reason = hasEntitlements
      ? 'Publication archived safely to preserve customer purchase and download entitlements.'
      : 'Publication archived and withdrawn from marketplace.';
    return { success: true, mode: 'ARCHIVED', reason };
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

    const existing = this.productsCache.get(productId);
    if (!existing) throw new Error('Digital product not found.');
    const previousStatus = existing.status;
    const now = new Date().toISOString();
    const product: DigitalProduct = {
      ...existing,
      status: newStatus,
      visibility: newStatus === 'PUBLISHED' ? 'PUBLIC' : 'PRIVATE',
      publishedAt: newStatus === 'PUBLISHED' ? (existing.publishedAt || now) : existing.publishedAt,
      updatedAt: now,
    };

    if (newStatus === 'PUBLISHED' && !product.isFree && (!Number.isFinite(product.price) || product.price <= 0)) {
      throw new Error('A paid digital product needs a valid price before it can be published.');
    }
    await updateDoc(doc(db, 'digitalProducts', productId), {
      status: newStatus,
      visibility: product.visibility,
      updatedAt: now,
      ...(newStatus === 'PUBLISHED' ? { publishedAt: product.publishedAt } : {}),
    });
    this.productsCache.set(productId, product);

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
    if (!product) throw new Error('Target digital product was not found.');

    for (const entitlement of this.entitlementsCache.values()) {
      if (entitlement.userId === userId && entitlement.productId === productId && entitlement.status === 'ACTIVE') {
        return entitlement;
      }
    }

    const now = new Date().toISOString();
    const entitlementId = ('ent-' + orderId + '-' + productId).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 240);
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
    const updatedProduct = { ...product, salesCount: (product.salesCount || 0) + 1, updatedAt: now };

    const batch = writeBatch(db);
    batch.set(doc(db, 'digitalEntitlements', entitlementId), entitlement);
    batch.update(doc(db, 'digitalProducts', productId), { salesCount: updatedProduct.salesCount, updatedAt: now });
    await batch.commit();

    this.entitlementsCache.set(entitlementId, entitlement);
    this.productsCache.set(productId, updatedProduct);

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

    const cached = this.entitlementsCache.get(entitlementId);
    const snapshot = cached ? null : await getDoc(doc(db, 'digitalEntitlements', entitlementId));
    const entitlement = cached || (snapshot?.exists() ? snapshot.data() as DigitalEntitlement : null);
    if (!entitlement) return false;

    const now = new Date().toISOString();
    const revoked: DigitalEntitlement = { ...entitlement, status: 'REVOKED', revokedAt: now };
    await updateDoc(doc(db, 'digitalEntitlements', entitlementId), {
      status: 'REVOKED',
      revokedAt: now,
    });
    this.entitlementsCache.set(entitlementId, revoked);
    return true;
  }

  public async getUserEntitlements(userId: string): Promise<DigitalEntitlement[]> {
    await this.init();
    const snapshot = await getDocs(query(collection(db, 'digitalEntitlements'), where('userId', '==', userId)));
    return snapshot.docs
      .map((entry) => entry.data() as DigitalEntitlement)
      .filter((entitlement) => entitlement.userId === userId && entitlement.status === 'ACTIVE')
      .sort((left, right) => new Date(right.grantedAt).getTime() - new Date(left.grantedAt).getTime());
  }

  public async getUserEntitlementForProduct(userId: string, productId: string): Promise<DigitalEntitlement | null> {
    await this.init();
    const snapshot = await getDocs(query(
      collection(db, 'digitalEntitlements'),
      where('userId', '==', userId),
      where('productId', '==', productId),
      where('status', '==', 'ACTIVE'),
    ));
    const row = snapshot.docs.find((entry) => {
      const entitlement = entry.data() as DigitalEntitlement;
      return entitlement.userId === userId && entitlement.productId === productId && entitlement.status === 'ACTIVE';
    });
    return row ? row.data() as DigitalEntitlement : null;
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

    const accessUrl = product.externalFileUrl || product.externalReadingUrl || product.publuuUrl;
    if (!accessUrl) throw new Error('No external reader or downloadable file is configured for this publication.');
    try {
      if (new URL(accessUrl).protocol !== 'https:') throw new Error('HTTPS is required.');
    } catch {
      throw new Error('The configured publication access URL is invalid.');
    }

    // Increment access count only after the entitlement and destination have been validated.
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

    // The actual reader/file remains hosted at the administrator-configured HTTPS URL.
    // Never fabricate a replacement PDF or synthetic publication content.
    const fileContent = Buffer.alloc(0);
    const fileName = product.fileMetadata.fileName || `${product.slug}.pdf`;
    const mimeType = product.fileMetadata.mimeType || 'application/octet-stream';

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

    const product = await this.getProductById(productId);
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

    await setDoc(doc(db, 'digitalProductReports', reportId), report);
    this.reportsCache.unshift(report);
    return report;
  }

  public async getProductReports(): Promise<DigitalProductReport[]> {
    await this.init();
    const snapshot = await getDocs(collection(db, 'digitalProductReports'));
    return snapshot.docs
      .map((entry) => entry.data() as DigitalProductReport)
      .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
  }
}

export const digitalProductService = new DigitalProductService();
