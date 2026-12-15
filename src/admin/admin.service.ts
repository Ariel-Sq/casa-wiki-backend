import {
  BadRequestException,
  Logger,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, In, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { ProductTemplate } from '@app/products/entities/product-template.entity';
import { ProductVariation } from '@app/products/entities/product-variation.entity';
import { ProductImage } from '@app/products/entities/product-image.entity';
import { Category } from '@app/categories/entities/category.entity';
import { User, UserRole, AuthProvider } from '@app/users/entities/user.entity';
import { Order, OrderStatus } from '@app/payments/entities/order.entity';
import { OrderItem } from '@app/payments/entities/order-item.entity';
import { Review, ReviewStatus } from '@app/reviews/entities/review.entity';
import { ModerationService } from '@app/reviews/services/moderation.service';
import { ReviewsService } from '@app/reviews/services/reviews.service';
import { EmailService } from '@app/notifications/email.service';
import { SiteService } from '@app/site/site.service';
import { publicImageUrl } from '@app/utils/image-url';
import type { IStorageService } from '@app/storage/storage.interface';
import { AdminAuditService } from './admin-audit.service';
import { signReceiptToken } from '@app/utils/receipt-token';
import { orderEmailFor } from '@app/notifications/order-emails';
import {
  CreateManualOrderDto,
  CreateProductDto,
  CreateVariationDto,
  InviteUserDto,
  UpdateImageDto,
  UpdateOrderStatusDto,
  UpdateHeroDto,
  UpdateProductDto,
  UpdateVariationDto,
  UpdateUserRoleDto,
} from './dto/admin.dto';
import type { AdminActor } from './admin.guard';

const IMAGE_PATH = 'products/legas';
const HERO_IMAGE_PATH = 'site/hero';
const MAX_IMAGES_PER_VARIATION = 6;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png'];

/**
 * "100x60", "100x60x40", "100 x 60 cm" → a measurement; everything else is a
 * plain variant label ("2 plazas", "Único", "Blanco").
 */
function isMeasurement(label: string): boolean {
  return /^\d+(\s*[x×]\s*\d+){1,2}(\s*cm)?$/i.test(label.trim());
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectRepository(ProductTemplate)
    private readonly templates: Repository<ProductTemplate>,
    @InjectRepository(ProductVariation)
    private readonly variations: Repository<ProductVariation>,
    @InjectRepository(ProductImage)
    private readonly images: Repository<ProductImage>,
    @InjectRepository(Category)
    private readonly categories: Repository<Category>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(Review)
    private readonly reviewRepository: Repository<Review>,
    private readonly moderation: ModerationService,
    private readonly reviewsService: ReviewsService,
    @Inject('StorageService')
    private readonly storage: IStorageService,
    private readonly audit: AdminAuditService,
    private readonly dataSource: DataSource,
    private readonly email: EmailService,
    private readonly site: SiteService,
  ) {}

  // ----- Reads -----

  /**
   * Paged catalogue for the panel: 20 rows at a time keeps the table usable
   * when the shop grows to hundreds of products.
   */
  async listProducts(q?: string, page = 1, pageSize = 20) {
    const safePage = Math.max(1, Math.trunc(page) || 1);
    const safeSize = Math.min(100, Math.max(1, Math.trunc(pageSize) || 20));

    const query = this.templates
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.categories', 'c')
      .leftJoinAndSelect('t.variations', 'v')
      .orderBy('t.name', 'ASC');

    if (q?.trim()) {
      query.andWhere('(t.name ILIKE :q OR t.slug ILIKE :q)', {
        q: `%${q.trim()}%`,
      });
    }

    // Count before pagination; the joins are to-one/uuid-keyed so they don't
    // multiply rows.
    const total = await query.getCount();
    const templates = await query
      .skip((safePage - 1) * safeSize)
      .take(safeSize)
      .getMany();

    // One query for every main image, keyed by variation.
    const variationIds = templates.flatMap((t) =>
      t.variations.map((v) => v.id),
    );
    const mainImages = variationIds.length
      ? await this.images.find({
          where: { variation_id: In(variationIds), isMain: true },
        })
      : [];
    const imageByVariation = new Map(
      mainImages.map((img) => [img.variation_id, img.path]),
    );

    const items = templates.map((t) => ({
      id: t.id,
      name: t.name,
      slug: t.slug,
      is_active: t.is_active,
      is_featured: t.is_featured,
      category: t.categories?.[0]?.name ?? null,
      variations: t.variations.length,
      minPrice: t.variations.length
        ? Math.min(...t.variations.map((v) => Number(v.price)))
        : 0,
      mainImage: t.variations.length
        ? (imageByVariation.get(t.variations[0].id) ?? null)
        : null,
      // Absolute URL (Blob CDN in production): the panel renders thumbnails
      // straight from it instead of proxying each byte through the API.
      mainImageUrl: t.variations.length
        ? publicImageUrl({
            path: imageByVariation.get(t.variations[0].id) ?? undefined,
          }) || null
        : null,
    }));

    return {
      items,
      total,
      page: safePage,
      pageSize: safeSize,
      totalPages: Math.max(1, Math.ceil(total / safeSize)),
    };
  }

  async getProduct(id: string) {
    const template = await this.templates.findOne({
      where: { id },
      relations: ['categories', 'variations'],
    });
    if (!template) throw new NotFoundException('Producto no encontrado');

    const variations = (template.variations ?? []).sort(
      (a, b) => a.sort_order - b.sort_order,
    );
    const variationIds = variations.map((v) => v.id);
    const images = variationIds.length
      ? await this.images.find({
          where: { variation_id: In(variationIds) },
          order: { sortOrder: 'ASC' },
        })
      : [];

    return {
      ...template,
      variations: variations.map((v) => ({
        ...v,
        images: images
          .filter((img) => img.variation_id === v.id)
          .map((img) => ({ ...img, url: publicImageUrl(img) })),
      })),
    };
  }

  async listCategories() {
    return this.categories.find({ order: { name: 'ASC' } });
  }

  /**
   * Only people with panel access (owner/admin/editor) are listed. Store
   * customers are not staff and never show up here; to give one access, invite
   * their email — the invite upgrades the existing row instead of duplicating
   * it.
   */
  async listUsers() {
    const ownerEmail = (process.env.OWNER_EMAIL || '').toLowerCase();
    const users = await this.users
      .createQueryBuilder('u')
      .where('u.role IN (:...roles)', {
        roles: [UserRole.OWNER, UserRole.ADMIN, UserRole.EDITOR],
      })
      .orWhere('LOWER(u.email) = :ownerEmail', { ownerEmail })
      .orderBy('u.createdAt', 'ASC')
      .getMany();
    return users.map((u) => ({
      id: u.id,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      role: u.role,
      createdAt: u.createdAt,
    }));
  }

  async listAudit(limit = 100) {
    return this.dataSource.query(
      `SELECT "actorEmail", "action", "entity", "entityId", "payload", "createdAt"
         FROM "admin_audit_log" ORDER BY "createdAt" DESC LIMIT $1`,
      [Math.min(Math.max(limit, 1), 500)],
    );
  }

  // ----- Writes -----

  /**
   * Create an empty product (template). Variants and photos are added from the
   * editor right after, so the shop never gets a product without price by
   * mistake: it starts hidden unless asked otherwise.
   */
  async createProduct(dto: CreateProductDto, actor: AdminActor) {
    const categories = dto.categoryIds?.length
      ? await this.categories.findBy({ id: In(dto.categoryIds) })
      : [];

    const base =
      dto.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || 'producto';

    let slug = base;
    let suffix = 2;
    while (await this.templates.findOne({ where: { slug } })) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }

    const template = this.templates.create({
      name: dto.name.trim(),
      slug,
      description: dto.description ?? '',
      specifications: dto.specifications ?? {},
      is_active: dto.is_active ?? false,
      is_featured: dto.is_featured ?? false,
      categories,
    });
    const saved = await this.templates.save(template);

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'create',
      entity: 'product',
      entityId: saved.id,
      payload: { name: saved.name, slug: saved.slug },
    });
    return saved;
  }

  async updateProduct(id: string, dto: UpdateProductDto, actor: AdminActor) {
    const template = await this.templates.findOne({
      where: { id },
      relations: ['categories'],
    });
    if (!template) throw new NotFoundException('Producto no encontrado');

    if (dto.name !== undefined) template.name = dto.name.trim();
    if (dto.description !== undefined) template.description = dto.description;
    if (dto.specifications !== undefined) {
      template.specifications = dto.specifications;
    }
    if (dto.is_active !== undefined) template.is_active = dto.is_active;
    if (dto.is_featured !== undefined) template.is_featured = dto.is_featured;

    if (dto.categoryIds) {
      // An empty list is valid: the product simply has no category yet.
      template.categories = dto.categoryIds.length
        ? await this.categories.findBy({ id: In(dto.categoryIds) })
        : [];
      if (template.categories.length !== dto.categoryIds.length) {
        throw new BadRequestException('Alguna categoría no existe');
      }
    }

    const saved = await this.templates.save(template);
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'update',
      entity: 'product',
      entityId: id,
      payload: dto,
    });
    return saved;
  }

  /**
   * New size/price for an existing product. The SKU and the display name are
   * derived from the template so the catalogue stays consistent.
   */
  async createVariation(
    productId: string,
    dto: CreateVariationDto,
    actor: AdminActor,
  ) {
    const template = await this.templates.findOne({
      where: { id: productId },
      relations: ['variations'],
    });
    if (!template) throw new NotFoundException('Producto no encontrado');

    // The label is free text: "100x60", "2 plazas", "Único", "King"…
    const label = dto.medida.trim().replace(/\s+/g, ' ');
    if (!label) {
      throw new BadRequestException('Ponele un nombre a la variante');
    }

    const slugPart =
      label
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'variante';

    let sku = `${template.slug}-${slugPart}`;
    let suffix = 2;
    while (await this.variations.findOne({ where: { sku } })) {
      sku = `${template.slug}-${slugPart}-${suffix}`;
      suffix += 1;
    }

    // Inherit the material from an existing variation when there is one. Any
    // product, in any wood, can be published from the panel; the storefront
    // has no material filter.
    const material = template.variations?.[0]?.attributes?.material as
      | string
      | undefined;

    const variation = this.variations.create({
      template_id: template.id,
      sku,
      name: `${template.name} · ${label}`,
      price: dto.price,
      // Keep the attribute meaningful: a real measurement goes to `medida`,
      // anything else ("2 plazas", "Único") is a variant label.
      attributes: {
        ...(isMeasurement(label) ? { medida: label } : { variante: label }),
        ...(material ? { material } : {}),
      },
      sort_order: template.variations?.length ?? 0,
    });
    const saved = await this.variations.save(variation);

    // Photos belong to the product: a new variant inherits the ones already
    // uploaded instead of starting empty.
    const templateImages = template.variations?.length
      ? await this.images.find({
          where: { variation_id: template.variations[0].id },
          order: { sortOrder: 'ASC' },
        })
      : [];
    for (const source of templateImages) {
      await this.images.save(
        this.images.create({
          url: source.url,
          path: source.path,
          isMain: source.isMain,
          sortOrder: source.sortOrder,
          altText: source.altText,
          variation_id: saved.id,
        }),
      );
    }

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'create',
      entity: 'variation',
      entityId: saved.id,
      payload: { variant: label, price: dto.price, sku },
    });
    return saved;
  }

  async updateVariation(
    id: string,
    dto: UpdateVariationDto,
    actor: AdminActor,
  ) {
    const variation = await this.variations.findOne({ where: { id } });
    if (!variation) throw new NotFoundException('Variante no encontrada');

    if (dto.name !== undefined) variation.name = dto.name.trim();
    if (dto.price !== undefined) variation.price = dto.price;
    if (dto.is_active !== undefined) variation.is_active = dto.is_active;

    const saved = await this.variations.save(variation);
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'update',
      entity: 'variation',
      entityId: id,
      payload: dto,
    });
    return saved;
  }

  /**
   * Upload a photo once and attach it to every variant of the product. Photos
   * are shared ("as fotos son del producto"), not per measurement.
   */
  async addProductImage(
    productId: string,
    file: Express.Multer.File | undefined,
    actor: AdminActor,
  ) {
    if (!file) throw new BadRequestException('Falta el archivo');
    if (!ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
      throw new BadRequestException('Formato no permitido (webp, jpg o png)');
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new BadRequestException(
        'La imagen supera los 4 MB (límite de subida)',
      );
    }

    const template = await this.templates.findOne({
      where: { id: productId },
      relations: ['variations'],
    });
    if (!template) throw new NotFoundException('Producto no encontrado');

    const variations = template.variations ?? [];
    if (variations.length === 0) {
      throw new BadRequestException(
        'Agregá al menos una variante y volvé a subir la foto',
      );
    }

    const current = await this.images.count({
      where: { variation_id: variations[0].id },
    });
    if (current >= MAX_IMAGES_PER_VARIATION) {
      throw new BadRequestException(
        `Máximo ${MAX_IMAGES_PER_VARIATION} fotos por producto`,
      );
    }

    const uploaded = await this.storage.uploadFile(file, IMAGE_PATH);

    let first: ProductImage | null = null;
    for (const variation of variations) {
      const own = await this.images.count({
        where: { variation_id: variation.id },
      });
      const saved = await this.images.save(
        this.images.create({
          url: `/api/images?path=${uploaded.path}`,
          path: uploaded.path,
          isMain: own === 0,
          sortOrder: own,
          altText: template.name,
          variation_id: variation.id,
        }),
      );
      if (!first) first = saved;
    }

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'upload-image',
      entity: 'product',
      entityId: productId,
      payload: { path: uploaded.path, variations: variations.length },
    });
    return first;
  }

  async addImage(
    variationId: string,
    file: Express.Multer.File | undefined,
    actor: AdminActor,
  ) {
    if (!file) throw new BadRequestException('Falta el archivo');
    if (!ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
      throw new BadRequestException('Formato no permitido (webp, jpg o png)');
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new BadRequestException(
        'La imagen supera los 4 MB (límite de subida)',
      );
    }

    const variation = await this.variations.findOne({
      where: { id: variationId },
    });
    if (!variation) throw new NotFoundException('Variante no encontrada');

    const existing = await this.images.find({
      where: { variation_id: variationId },
    });
    if (existing.length >= MAX_IMAGES_PER_VARIATION) {
      throw new BadRequestException(
        `Máximo ${MAX_IMAGES_PER_VARIATION} fotos por variante`,
      );
    }

    const uploaded = await this.storage.uploadFile(file, IMAGE_PATH);

    const image = this.images.create({
      url: `/api/images?path=${uploaded.path}`,
      path: uploaded.path,
      isMain: existing.length === 0,
      sortOrder: existing.length,
      altText: variation.name,
      variation_id: variationId,
    });
    const saved = await this.images.save(image);

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'upload-image',
      entity: 'variation',
      entityId: variationId,
      payload: { path: uploaded.path },
    });
    return saved;
  }

  async updateImage(id: string, dto: UpdateImageDto, actor: AdminActor) {
    const image = await this.images.findOne({ where: { id } });
    if (!image) throw new NotFoundException('Imagen no encontrada');

    if (dto.isMain === true) {
      // One main photo per product: the same path is the main image of every
      // variant it belongs to.
      const templateId = await this.templateIdForVariation(image.variation_id);
      if (templateId) {
        const variationIds = await this.variationIdsForTemplate(templateId);
        await this.images
          .createQueryBuilder()
          .update(ProductImage)
          .set({ isMain: false })
          .where('variation_id IN (:...ids)', { ids: variationIds })
          .execute();
        await this.images.update(
          { path: image.path, variation_id: In(variationIds) },
          { isMain: true },
        );
      } else {
        await this.images.update(
          { variation_id: image.variation_id },
          { isMain: false },
        );
        image.isMain = true;
        await this.images.save(image);
      }
      image.isMain = true;
    } else if (dto.isMain === false) {
      image.isMain = false;
    }
    if (dto.sortOrder !== undefined) image.sortOrder = dto.sortOrder;
    if (dto.altText !== undefined) image.altText = dto.altText;

    const saved = await this.images.save(image);
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'update',
      entity: 'image',
      entityId: id,
      payload: dto,
    });
    return saved;
  }

  async deleteImage(id: string, actor: AdminActor) {
    const image = await this.images.findOne({ where: { id } });
    if (!image) throw new NotFoundException('Imagen no encontrada');

    const templateId = await this.templateIdForVariation(image.variation_id);
    const variationIds = templateId
      ? await this.variationIdsForTemplate(templateId)
      : [image.variation_id];

    // Photos are shared: the row exists once per variant with the same path.
    const rows = await this.images.find({
      where: { path: image.path, variation_id: In(variationIds) },
    });

    const uniqueLeft = await this.images
      .createQueryBuilder('i')
      .select('COUNT(DISTINCT i.path)', 'count')
      .where('i.variation_id IN (:...ids)', { ids: variationIds })
      .andWhere('i.path <> :path', { path: image.path })
      .getRawOne<{ count: string }>();

    if (!uniqueLeft || Number(uniqueLeft.count) === 0) {
      throw new BadRequestException(
        'Cada producto necesita al menos una foto. Subí otra antes de borrar esta.',
      );
    }

    await this.images.remove(rows);

    // Every variant that lost its main photo promotes its first remaining one.
    for (const variationId of variationIds) {
      const hasMain = await this.images.findOne({
        where: { variation_id: variationId, isMain: true },
      });
      if (!hasMain) {
        const next = await this.images.findOne({
          where: { variation_id: variationId },
          order: { sortOrder: 'ASC' },
        });
        if (next) {
          next.isMain = true;
          await this.images.save(next);
        }
      }
    }

    // The file is only removed once nothing else points at it.
    const stillUsed = await this.images.count({ where: { path: image.path } });
    if (stillUsed === 0) {
      await this.storage.deleteFile(image.path).catch(() => undefined);
    }

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'delete',
      entity: 'image',
      entityId: id,
      payload: { path: image.path },
    });
    return { ok: true };
  }

  async updateUserRole(id: string, dto: UpdateUserRoleDto, actor: AdminActor) {
    if (!actor.isOwner) {
      throw new BadRequestException('Solo el dueño puede cambiar roles');
    }
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('Usuario no encontrado');

    const ownerEmail = (process.env.OWNER_EMAIL || '').toLowerCase();
    if (
      user.role === UserRole.OWNER ||
      (ownerEmail && user.email.toLowerCase() === ownerEmail)
    ) {
      throw new BadRequestException('El rol del dueño no se puede cambiar');
    }

    user.role = dto.role;
    const saved = await this.users.save(user);
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'update-role',
      entity: 'user',
      entityId: id,
      payload: { role: dto.role, email: user.email },
    });
    return { id: saved.id, email: saved.email, role: saved.role };
  }

  async deleteProduct(id: string, actor: AdminActor) {
    const template = await this.templates.findOne({ where: { id } });
    if (!template) throw new NotFoundException('Producto no encontrado');

    await this.templates.remove(template);
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'delete',
      entity: 'product',
      entityId: id,
      payload: { name: template.name, slug: template.slug },
    });
    return { ok: true };
  }

  // ----- Orders -----

  async listOrders(status?: string) {
    const rows = await this.dataSource.query(
      `SELECT o.id, o.status, o."totalAmount", o."customerName", o."customerEmail",
              o."customerPhone", o."customerDni", o."deliveryMethod",
              o."deliveryAddress", o."deliveryNumber", o."deliveryFloor",
              o."deliveryApartment",
              o."deliveryCity", o."deliveryState", o."deliveryPostalCode",
              o."deliveryNotes", o."depositAmount",
              o."balanceAmount", o."depositPaidAt", o."createdAt", o."source",
              COALESCE(SUM(oi.quantity), 0)::int AS items,
              STRING_AGG(oi.title, ' · ') AS titles
         FROM orders o
         LEFT JOIN order_items oi ON oi."orderId" = o.id
         ${status ? 'WHERE o.status = $1' : ''}
         GROUP BY o.id
         ORDER BY o."createdAt" DESC
         LIMIT 200`,
      status ? [status] : [],
    );
    return rows.map((row: { id: string }) => ({
      ...row,
      receiptUrl: this.buildReceiptUrl(row.id),
    }));
  }

  /** Signed public link to an order's printable receipt (no login needed). */
  async orderReceiptLink(id: string) {
    const rows = await this.dataSource.query(
      'SELECT id FROM orders WHERE id::text = $1',
      [id],
    );
    if (!rows.length) {
      throw new NotFoundException('Order not found');
    }
    return { url: this.buildReceiptUrl(id) };
  }

  private buildReceiptUrl(orderId: string): string {
    const site = (
      process.env.FRONTEND_URL ?? 'https://casawiki.tienda'
    ).replace(/\/$/, '');
    return `${site}/comprobante/${orderId}?t=${signReceiptToken(orderId)}`;
  }

  /**
   * Order id with a display reference (first 8 hex chars) that no other order
   * uses. The full UUID is unique by construction; the short reference is what
   * the buyer sees on WhatsApp/receipts, so it gets its own check.
   */
  private async allocateOrderId(): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = randomUUID();
      const clash = await this.dataSource.query(
        'SELECT 1 FROM orders WHERE left(id::text, 8) = $1 LIMIT 1',
        [id.slice(0, 8)],
      );
      if (!clash.length) return id;
    }
    throw new Error('Could not allocate a unique order reference');
  }

  /**
   * Manual sale typed in from the panel (WhatsApp/phone). Same order table and
   * receipt workflow as the storefront; totals and deposit are recomputed here,
   * never trusted from the client.
   */
  async createManualOrder(dto: CreateManualOrderDto, actor: AdminActor) {
    if (
      dto.deliveryMethod === 'delivery' &&
      (!dto.deliveryAddress?.trim() ||
        !dto.deliveryNumber?.trim() ||
        !dto.deliveryCity?.trim() ||
        !dto.deliveryState?.trim() ||
        !dto.deliveryPostalCode?.trim())
    ) {
      throw new BadRequestException(
        'Completá la dirección de entrega: calle, número, localidad, provincia y código postal.',
      );
    }

    const variationIds = dto.items
      .map((item) => item.variationId)
      .filter((id): id is string => Boolean(id));
    const variations = variationIds.length
      ? await this.variations.find({ where: { id: In(variationIds) } })
      : [];
    const variationById = new Map(variations.map((v) => [v.id, v]));

    const round2 = (value: number) => Math.round(value * 100) / 100;
    const lines = dto.items.map((item) => {
      if (item.variationId) {
        const variation = variationById.get(item.variationId);
        if (!variation) {
          throw new BadRequestException('Producto del catálogo no encontrado');
        }
        return {
          productVariationId: variation.id,
          title: variation.name,
          quantity: item.quantity,
          unitPrice: round2(item.unitPrice ?? Number(variation.price)),
        };
      }
      if (!item.title?.trim() || item.unitPrice === undefined) {
        throw new BadRequestException(
          'Cada ítem libre necesita una descripción y un precio.',
        );
      }
      return {
        productVariationId: null,
        title: item.title.trim(),
        quantity: item.quantity,
        unitPrice: round2(item.unitPrice),
      };
    });

    const totalAmount = round2(
      lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0),
    );
    if (totalAmount <= 0) {
      throw new BadRequestException('El total del pedido tiene que ser mayor a cero.');
    }

    const depositAmount =
      dto.depositAmount !== undefined
        ? round2(dto.depositAmount)
        : round2(totalAmount * 0.5);
    if (depositAmount > totalAmount) {
      throw new BadRequestException('La seña no puede superar el total del pedido.');
    }
    const balanceAmount = round2(totalAmount - depositAmount);

    const status = dto.depositPaid
      ? OrderStatus.PAID_PREPARING
      : OrderStatus.PENDING_TRANSFER;

    const email = dto.customerEmail?.trim().toLowerCase() || null;
    const customer = email
      ? await this.users.findOne({ where: { email } })
      : null;

    const orderId = await this.allocateOrderId();

    const order = await this.dataSource.transaction(async (manager) => {
      const orderRepo = manager.getRepository(Order);
      const itemRepo = manager.getRepository(OrderItem);

      const saved = await orderRepo.save(
        orderRepo.create({
          id: orderId,
          userId: customer?.id,
          status,
          totalAmount,
          customerName: dto.customerName.trim(),
          customerEmail: email,
          customerPhone: dto.customerPhone?.trim() || null,
          customerDni: dto.customerDni?.trim() || null,
          deliveryMethod: dto.deliveryMethod,
          deliveryAddress:
            dto.deliveryMethod === 'delivery'
              ? dto.deliveryAddress?.trim() || null
              : null,
          deliveryNumber:
            dto.deliveryMethod === 'delivery'
              ? dto.deliveryNumber?.trim() || null
              : null,
          deliveryFloor:
            dto.deliveryMethod === 'delivery'
              ? dto.deliveryFloor?.trim() || null
              : null,
          deliveryApartment:
            dto.deliveryMethod === 'delivery'
              ? dto.deliveryApartment?.trim() || null
              : null,
          deliveryCity:
            dto.deliveryMethod === 'delivery'
              ? dto.deliveryCity?.trim() || null
              : null,
          deliveryState:
            dto.deliveryMethod === 'delivery'
              ? dto.deliveryState?.trim() || null
              : null,
          deliveryPostalCode:
            dto.deliveryMethod === 'delivery'
              ? dto.deliveryPostalCode?.trim() || null
              : null,
          deliveryNotes:
            dto.deliveryMethod === 'delivery'
              ? dto.deliveryNotes?.trim() || null
              : null,
          depositAmount,
          balanceAmount,
          depositPaidAt: dto.depositPaid ? new Date() : null,
          source: 'manual',
          createdByUserId: actor.id,
          internalNotes: dto.internalNotes?.trim() || null,
        }),
      );

      const items: OrderItem[] = [];
      for (const line of lines) {
        items.push(
          await itemRepo.save(
            itemRepo.create({
              orderId: saved.id,
              ...line,
            }),
          ),
        );
      }
      saved.items = items;
      return saved;
    });

    if (dto.sendEmail !== false && email) {
      const content = orderEmailFor(status, order.id, {
        depositAmount,
        balanceAmount,
      });
      if (content) {
        await this.email
          .send(email, content.subject, content.text)
          .catch((error) =>
            this.logger.warn(
              `Manual order email failed for ${order.id}: ${error.message}`,
            ),
          );
      }
    }

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'create-order',
      entity: 'order',
      entityId: order.id,
      payload: { source: 'manual', totalAmount, depositPaid: dto.depositPaid },
    });

    return {
      id: order.id,
      receiptUrl: this.buildReceiptUrl(order.id),
      totalAmount,
      depositAmount,
      balanceAmount,
      status,
    };
  }

  async updateOrderStatus(
    id: string,
    dto: UpdateOrderStatusDto,
    actor: AdminActor,
  ) {
    const order = await this.dataSource.getRepository(Order).findOne({
      where: { id },
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');

    order.status = dto.status as OrderStatus;
    await this.dataSource.getRepository(Order).save(order);
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'update-status',
      entity: 'order',
      entityId: id,
      payload: { status: dto.status },
    });
    return { ok: true, status: order.status };
  }

  async markDepositPaid(id: string, actor: AdminActor) {
    await this.dataSource.query(
      `UPDATE orders SET "depositPaidAt" = now(), status = 'paid_preparing', "updatedAt" = now() WHERE id = $1`,
      [id],
    );
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'deposit-paid',
      entity: 'order',
      entityId: id,
    });
    return { ok: true };
  }

  // ----- Users -----

  /**
   * Pre-authorise an email with a role. The person then signs in with Google
   * (which creates/links their user row) and already has the permissions.
   */
  async inviteUser(dto: InviteUserDto, actor: AdminActor) {
    if (!actor.isOwner) {
      throw new ForbiddenException('Solo el dueño puede invitar usuarios');
    }
    const email = dto.email.trim().toLowerCase();

    let user = await this.users.findOne({ where: { email } });
    if (!user) {
      user = this.users.create({
        email,
        firstName: email.split('@')[0],
        lastName: '',
        role: dto.role,
        authProvider: AuthProvider.GOOGLE,
      });
    } else {
      user.role = dto.role;
    }
    const saved = await this.users.save(user);

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'invite',
      entity: 'user',
      entityId: saved.id,
      payload: { email, role: dto.role },
    });

    const site = (
      process.env.FRONTEND_URL ?? 'https://casawiki.tienda'
    ).replace(/\/$/, '');
    // The panel lives on its own subdomain (admin.<site>); /admin on the
    // storefront answers 404 by design.
    const panel =
      process.env.ADMIN_PANEL_URL ??
      site.replace('://www.', '://').replace('://', '://admin.');
    const roleLabel =
      dto.role === UserRole.ADMIN
        ? 'administrador'
        : dto.role === UserRole.EDITOR
          ? 'editor'
          : 'cliente';
    const emailSent = await this.email.send(
      saved.email,
      'Te invitaron al panel de Casa Wiki',
      `Hola!\n\nTe habilitamos acceso al panel de Casa Wiki con rol de ${roleLabel}.\n\n` +
        `Para entrar: abrí ${panel} e iniciá sesión con Google usando este mismo email.\n\n` +
        `Si no esperabas este mensaje, ignorá este correo.\n\n— Casa Wiki`,
    );

    this.logger.log(
      `invite: ${saved.email} role=${dto.role} emailSent=${emailSent}`,
    );

    return {
      id: saved.id,
      email: saved.email,
      role: saved.role,
      emailSent,
    };
  }

  // ----- Sales stats -----

  async getStats(days = 30) {
    const span = Math.min(365, Math.max(1, days));
    const revenueStatuses = [
      OrderStatus.PAID_PREPARING,
      OrderStatus.PAID_READY_TO_SHIP,
      OrderStatus.PAID_SHIPPED,
      OrderStatus.PAID_DELIVERED,
    ];

    const [totals] = await this.dataSource.query(
      `SELECT COUNT(*)::int AS orders,
              COALESCE(SUM("totalAmount"), 0)::float AS revenue,
              COALESCE(AVG("totalAmount"), 0)::float AS average
         FROM orders
        WHERE status = ANY($1)
          AND "createdAt" >= now() - ($2 || ' days')::interval`,
      [revenueStatuses, span],
    );

    const byStatus = await this.dataSource.query(
      `SELECT status, COUNT(*)::int AS count
         FROM orders
        WHERE "createdAt" >= now() - ($1 || ' days')::interval
        GROUP BY status
        ORDER BY count DESC`,
      [span],
    );

    const daily = await this.dataSource.query(
      `SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS orders,
              COALESCE(SUM("totalAmount"), 0)::float AS revenue
         FROM orders
        WHERE status = ANY($1)
          AND "createdAt" >= now() - ($2 || ' days')::interval
        GROUP BY 1
        ORDER BY 1`,
      [revenueStatuses, span],
    );

    const topProducts = await this.dataSource.query(
      `SELECT oi.title,
              SUM(oi.quantity)::int AS units,
              SUM(oi.quantity * oi."unitPrice")::float AS revenue
         FROM order_items oi
         JOIN orders o ON o.id = oi."orderId"
        WHERE o.status = ANY($1)
          AND o."createdAt" >= now() - ($2 || ' days')::interval
        GROUP BY oi.title
        ORDER BY units DESC
        LIMIT 5`,
      [revenueStatuses, span],
    );

    return { days: span, totals, byStatus, daily, topProducts };
  }

  // ----- Home hero -----

  async getHero() {
    const hero = await this.site.getHero();
    return {
      ...this.site.toPublic(hero),
      imagePath: hero.imagePath,
      updatedAt: hero.updatedAt,
    };
  }

  async updateHero(dto: UpdateHeroDto, actor: AdminActor) {
    await this.site.updateHero(dto);
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'update',
      entity: 'hero',
      payload: { ...dto },
    });
    return this.getHero();
  }

  async uploadHeroImage(file: Express.Multer.File, actor: AdminActor) {
    if (!file) {
      throw new BadRequestException('Falta la imagen');
    }
    if (!ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
      throw new BadRequestException('Formato no permitido (webp, jpg o png)');
    }
    if (file.size > MAX_IMAGE_BYTES) {
      throw new BadRequestException(
        'La imagen supera los 4 MB (límite de subida)',
      );
    }

    const uploaded = await this.storage.uploadFile(file, HERO_IMAGE_PATH);
    const { previousPath } = await this.site.setImage(uploaded.path);

    if (previousPath && previousPath !== uploaded.path) {
      // Best effort: an orphaned file is harmless, a failed upload is not.
      await this.storage.deleteFile(previousPath).catch(() => undefined);
    }

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'update-image',
      entity: 'hero',
      payload: { path: uploaded.path },
    });
    return this.getHero();
  }

  async deleteHeroImage(actor: AdminActor) {
    const { previousPath } = await this.site.clearImage();
    if (previousPath) {
      await this.storage.deleteFile(previousPath).catch(() => undefined);
    }
    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'delete-image',
      entity: 'hero',
    });
    return this.getHero();
  }

  // ----- Categories -----

  /** Create a category from the panel (new product form / editor). */
  async createCategory(name: string, actor: AdminActor) {
    const clean = name.trim();
    if (clean.length < 2) {
      throw new BadRequestException('El nombre es demasiado corto');
    }

    const base =
      clean
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || 'categoria';

    let slug = base;
    let suffix = 2;
    while (await this.categories.findOne({ where: { slug } })) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }

    const category = this.categories.create({
      name: clean,
      slug,
      level: 1,
      is_active: true,
      sort_order: 0,
    });
    const saved = await this.categories.save(category);

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'create',
      entity: 'category',
      entityId: saved.id,
      payload: { name: saved.name, slug: saved.slug },
    });

    return { id: saved.id, name: saved.name, slug: saved.slug };
  }

  // ----- Helpers -----

  private async templateIdForVariation(
    variationId: string,
  ): Promise<string | null> {
    const variation = await this.variations.findOne({
      where: { id: variationId },
    });
    return variation?.template_id ?? null;
  }

  private async variationIdsForTemplate(templateId: string): Promise<string[]> {
    const rows = await this.variations.find({
      where: { template_id: templateId },
    });
    return rows.map((v) => v.id);
  }

  /**
   * Remove a variant. Refused when past orders point at it (history must stay
   * readable); deactivating it is the alternative.
   */
  async deleteVariation(id: string, actor: AdminActor) {
    const variation = await this.variations.findOne({ where: { id } });
    if (!variation) throw new NotFoundException('Variante no encontrada');

    const template = await this.templates.findOne({
      where: { id: variation.template_id },
      relations: ['variations'],
    });
    if (!template) throw new NotFoundException('Producto no encontrado');
    if ((template.variations?.length ?? 0) <= 1) {
      throw new BadRequestException(
        'El producto necesita al menos una variante',
      );
    }

    const used = await this.dataSource.query(
      'SELECT 1 FROM order_items WHERE "productVariationId" = $1 LIMIT 1',
      [id],
    );
    if (Array.isArray(used) && used.length > 0) {
      throw new BadRequestException(
        'Esta variante tiene pedidos: desactivala en vez de borrarla',
      );
    }

    // Keep the product's photos: hand them to the remaining variants before
    // dropping this one (a photo may exist only here).
    const own = await this.images.find({ where: { variation_id: id } });
    const others = (template.variations ?? []).filter((v) => v.id !== id);
    for (const image of own) {
      for (const other of others) {
        const already = await this.images.findOne({
          where: { variation_id: other.id, path: image.path },
        });
        if (!already) {
          await this.images.save(
            this.images.create({
              url: image.url,
              path: image.path,
              isMain: false,
              sortOrder: image.sortOrder,
              altText: image.altText,
              variation_id: other.id,
            }),
          );
        }
      }
    }

    await this.images.delete({ variation_id: id });
    await this.variations.remove(variation);

    // Any variant that ended up without a main photo gets one.
    for (const other of others) {
      const hasMain = await this.images.findOne({
        where: { variation_id: other.id, isMain: true },
      });
      if (!hasMain) {
        const first = await this.images.findOne({
          where: { variation_id: other.id },
          order: { sortOrder: 'ASC' },
        });
        if (first) {
          first.isMain = true;
          await this.images.save(first);
        }
      }
    }

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'delete',
      entity: 'variation',
      entityId: id,
      payload: { name: variation.name },
    });
    return { ok: true };
  }

  /** Delete a category; products that used it stay, just without it. */
  async deleteCategory(id: string, actor: AdminActor) {
    const category = await this.categories.findOne({ where: { id } });
    if (!category) throw new NotFoundException('Categoría no encontrada');

    const used = await this.dataSource.query(
      'SELECT COUNT(*)::int AS count FROM product_templates_categories WHERE category_id = $1',
      [id],
    );
    const products = Number(used?.[0]?.count ?? 0);

    await this.categories.remove(category);

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'delete',
      entity: 'category',
      entityId: id,
      payload: { name: category.name, slug: category.slug, products },
    });
    return { ok: true, products };
  }

  // ----- Reviews -----

  /** Moderation queue; `status` is a ReviewStatus or "all". */
  async listReviews(status?: string) {
    const qb = this.reviewRepository
      .createQueryBuilder('review')
      .leftJoinAndSelect('review.user', 'user')
      .leftJoinAndSelect('review.productVariation', 'variation')
      .orderBy('review.createdAt', 'DESC');

    if (status && status !== 'all') {
      qb.where('review.status = :status', { status });
    }

    const rows = await qb.getMany();
    return rows.map((review) => {
      const author =
        review.authorName ??
        [review.user?.firstName, review.user?.lastName]
          .filter(Boolean)
          .join(' ')
          .trim();
      return {
        id: review.id,
        rating: review.rating,
        title: review.title,
        content: review.content,
        authorName: author || null,
        status: review.status,
        isVerifiedPurchase: review.isVerifiedPurchase,
        createdAt: review.createdAt,
        product: review.productVariation?.name ?? 'Producto',
        userEmail: review.user?.email ?? null,
      };
    });
  }

  async setReviewStatus(
    id: string,
    status: ReviewStatus,
    actor: AdminActor,
  ): Promise<Review> {
    const review = await this.reviewRepository.findOne({ where: { id } });
    if (!review) throw new NotFoundException('Reseña no encontrada');

    let saved: Review;
    switch (status) {
      case ReviewStatus.APPROVED:
        saved = await this.moderation.approveReview(id, actor.id);
        break;
      case ReviewStatus.REJECTED:
        saved = await this.moderation.rejectReview(
          id,
          actor.id,
          'Rechazada desde el panel',
        );
        break;
      case ReviewStatus.HIDDEN:
        saved = await this.moderation.hideReview(
          id,
          actor.id,
          'Oculta desde el panel',
        );
        break;
      case ReviewStatus.PENDING:
        review.status = ReviewStatus.PENDING;
        review.moderationReason = null as unknown as string;
        review.moderatedBy = null as unknown as string;
        saved = await this.reviewRepository.save(review);
        await this.reviewsService.recomputeRatingSummary(
          review.productVariationId,
        );
        break;
      default:
        throw new BadRequestException('Estado de reseña inválido');
    }

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'update',
      entity: 'review',
      entityId: id,
      payload: { status },
    });
    return saved;
  }

  async deleteReview(id: string, actor: AdminActor) {
    const review = await this.reviewRepository.findOne({ where: { id } });
    if (!review) throw new NotFoundException('Reseña no encontrada');

    const variationId = review.productVariationId;
    await this.reviewRepository.remove(review);
    await this.reviewsService.recomputeRatingSummary(variationId);

    await this.audit.log({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'delete',
      entity: 'review',
      entityId: id,
      payload: { title: review.title, rating: review.rating },
    });
    return { ok: true };
  }
}
