import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { UserRole } from '@app/users/entities/user.entity';

/** Optional text fields: an empty input means "not provided", not an invalid value. */
const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

export class CreateProductDto {
  @IsString()
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  categoryIds?: string[];

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  @IsOptional()
  @IsObject()
  specifications?: Record<string, string>;
}

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsObject()
  specifications?: Record<string, string>;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  categoryIds?: string[];
}

export class CreateVariationDto {
  /**
   * Free-form label: "100x60", "2 plazas", "Único", "King"… Anything the
   * product needs; it is not parsed as a measurement.
   */
  @IsString()
  @MaxLength(60)
  medida: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price: number;
}

export class UpdateVariationDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price?: number;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateImageDto {
  @IsOptional()
  @IsBoolean()
  isMain?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  altText?: string;
}

export class UpdateUserRoleDto {
  @IsIn([UserRole.ADMIN, UserRole.EDITOR, UserRole.CUSTOMER])
  role: UserRole;
}

export class UpdateOrderStatusDto {
  @IsIn([
    'pending_transfer',
    'paid_preparing',
    'paid_ready_to_ship',
    'paid_shipped',
    'paid_delivered',
    'cancelled',
    'refunded',
  ])
  status: string;
}

export class InviteUserDto {
  @IsEmail()
  email: string;

  @IsIn([UserRole.ADMIN, UserRole.EDITOR, UserRole.CUSTOMER])
  role: UserRole;
}

export class CreateCategoryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  name: string;
}

export class UpdateHeroDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  headline?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  subheadline?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  ctaLabel?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  ctaHref?: string;

  @IsOptional()
  @IsBoolean()
  showText?: boolean;

  /** 0 = photo untouched, 60 = heavy veil. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  overlayOpacity?: number;

  /** 0 = show the top of the photo, 100 = show the bottom. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  imagePosition?: number;
}

export class UpdateReviewStatusDto {
  @IsIn(['pending', 'approved', 'rejected', 'hidden'])
  status: 'pending' | 'approved' | 'rejected' | 'hidden';
}

/**
 * One line of a manual order. Either a catalogue variation (`variationId`) or
 * a free line with its own title and price (a custom piece that is not in the
 * catalogue). Prices are always re-validated server-side.
 */
export class ManualOrderItemDto {
  @IsOptional()
  @IsUUID('4')
  variationId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title?: string;

  @IsInt()
  @Min(1)
  quantity: number;

  /** Negociated unit price; falls back to the catalogue price. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitPrice?: number;
}

/**
 * Sale typed in from the admin panel (WhatsApp/phone orders). It reuses the
 * same order table as the storefront, so the receipt link and the deposit
 * workflow keep working unchanged.
 */
export class CreateManualOrderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  customerName: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsEmail()
  customerEmail?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  customerPhone?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(30)
  customerDni?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ManualOrderItemDto)
  items: ManualOrderItemDto[];

  @IsIn(['delivery', 'pickup'])
  deliveryMethod: 'delivery' | 'pickup';

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  deliveryAddress?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  deliveryNumber?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  deliveryFloor?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  deliveryApartment?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deliveryCity?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deliveryState?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  deliveryPostalCode?: string;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  deliveryNotes?: string;

  /** Defaults to 50% of the total. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  depositAmount?: number;

  /** Deposit already collected: the order starts in `paid_preparing`. */
  @IsBoolean()
  depositPaid: boolean;

  /** Send the usual confirmation email to the buyer (default true). */
  @IsOptional()
  @IsBoolean()
  sendEmail?: boolean;

  /** Shop-only notes; never printed on the buyer receipt. */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  internalNotes?: string;
}
