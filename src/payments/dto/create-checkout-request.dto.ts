import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  CHECKOUT_PAYMENT_METHODS,
  type CheckoutPaymentMethod,
} from '../payment-method.config';

/**
 * Optional body for POST /api/payments/mercadopago/checkout. The shopper
 * fills in their contact info on the frontend form; we snapshot it onto
 * the order so coordinating delivery later doesn't need a join (or, for
 * anon orders, doesn't need anything beyond the order itself).
 */
export class CreateCheckoutRequestDto {
  @ApiPropertyOptional({
    description:
      'How the shopper will pay inside MercadoPago. The card price is the list ' +
      'price (cash/transfer pays 20% off the list) and can be split into 6 fixed ' +
      'installments. Defaults to credit_card.',
    enum: CHECKOUT_PAYMENT_METHODS,
  })
  @IsOptional()
  @IsIn(CHECKOUT_PAYMENT_METHODS)
  paymentMethod?: CheckoutPaymentMethod;
  @ApiPropertyOptional({ example: 'Ana' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  customerFirstName?: string;

  @ApiPropertyOptional({ example: 'Gómez' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  customerLastName?: string;

  @ApiPropertyOptional({ example: 'cliente@example.com' })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  customerEmail?: string;

  @ApiPropertyOptional({ example: '+54 9 11 1234-5678' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  customerPhone?: string;

  @ApiPropertyOptional({ example: '30123456' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  customerDni?: string;

  @ApiPropertyOptional({ enum: ['delivery', 'pickup'] })
  @IsOptional()
  @IsIn(['delivery', 'pickup'])
  deliveryMethod?: 'delivery' | 'pickup';

  @ApiPropertyOptional({ example: 'Av. Siempre Viva' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  deliveryAddress?: string;

  @ApiPropertyOptional({ example: '742' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  deliveryNumber?: string;

  @ApiPropertyOptional({ example: '3' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  deliveryFloor?: string;

  @ApiPropertyOptional({ example: 'B' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  deliveryApartment?: string;

  @ApiPropertyOptional({ example: 'Buenos Aires' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deliveryCity?: string;

  @ApiPropertyOptional({ example: 'CABA' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deliveryState?: string;

  @ApiPropertyOptional({ example: 'C1043' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  deliveryPostalCode?: string;

  @ApiPropertyOptional({
    example: 'Entre Av. Rivadavia y Mitre, portón negro, timbre 3B',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  deliveryNotes?: string;

  @ApiPropertyOptional({
    description:
      'Idempotency key for this checkout attempt. A repeated call with the ' +
      'same key reuses the live order/preference instead of creating another.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  idempotencyKey?: string;
}
