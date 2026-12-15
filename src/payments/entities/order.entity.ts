import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { OrderItem } from './order-item.entity';
import { OrderPaymentDetail } from './order-payment-detail.entity';
import { User } from '@app/users/entities/user.entity';

export enum OrderStatus {
  PROCESSING_PAYMENT = 'processing_payment',
  // Placed with transfer/cash, awaiting payment coordination by WhatsApp.
  // Not auto-cancelled by the 90-min MercadoPago sweep (a much longer one
  // handles abandoned transfers).
  PENDING_TRANSFER = 'pending_transfer',
  PAID_PREPARING = 'paid_preparing',
  PAID_READY_TO_SHIP = 'paid_ready_to_ship',
  PAID_SHIPPED = 'paid_shipped',
  PAID_DELIVERED = 'paid_delivered',
  CANCELLED = 'cancelled',
  // Abandoned/superseded checkouts (previous MP checkouts, expired transfer
  // orders). Hidden from the customer's order history; distinct from a
  // user/admin CANCELLED order.
  EXPIRED = 'expired',
  REFUNDED = 'refunded',
}

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ nullable: true })
  userId: string;

  @Column({ nullable: true })
  sessionId: string;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({
    type: 'enum',
    enum: OrderStatus,
    default: OrderStatus.PROCESSING_PAYMENT,
  })
  status: OrderStatus;

  @Column('decimal', { precision: 10, scale: 2 })
  totalAmount: number;

  /** Full name as entered at checkout (first + last). */
  @Column({ type: 'varchar', length: 200, nullable: true })
  customerName: string | null;

  @Column({ type: 'varchar', nullable: true })
  customerEmail: string | null;

  @Column({ type: 'varchar', nullable: true })
  customerPhone: string | null;

  @Column({ type: 'varchar', nullable: true })
  customerDni: string | null;

  @Column({ type: 'varchar', nullable: true, default: 'delivery' })
  deliveryMethod: string | null;

  /** Street. */
  @Column({ type: 'varchar', nullable: true })
  deliveryAddress: string | null;

  /** House number, kept apart so the address stays unambiguous. */
  @Column({ type: 'varchar', length: 20, nullable: true })
  deliveryNumber: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  deliveryFloor: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  deliveryApartment: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  deliveryCity: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  deliveryState: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  deliveryPostalCode: string | null;

  /** Between streets, gate, access hours, other references. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  deliveryNotes: string | null;

  /**
   * Deposit on cash/transfer orders (pickup or delivery): 50% paid by
   * transfer to reserve and start production, balance on delivery/pickup.
   * Both stay null for shipments and for MercadoPago orders.
   */
  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  depositAmount: number | null;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  balanceAmount: number | null;

  /** Set when the shop confirms the deposit transfer landed. */
  @Column({ type: 'timestamptz', nullable: true })
  depositPaidAt: Date | null;

  /**
   * MercadoPago preference id — lets a superseded checkout expire its MP
   * preference so the old payment link stops being payable.
   */
  @Column({ type: 'varchar', nullable: true })
  preferenceId: string | null;

  /**
   * Client-provided idempotency key for a checkout attempt. A re-click (same
   * cart signature) reuses the live order/preference instead of creating a
   * new order. Nullable: orders created before this column / offline orders.
   */
  @Column({ type: 'varchar', nullable: true })
  checkoutKey: string | null;

  /** `store` for storefront checkouts, `manual` for admin-panel sales. */
  @Column({ type: 'varchar', default: 'store' })
  source: string;

  /** Admin user who created a manual order; null for storefront orders. */
  @Column({ type: 'uuid', nullable: true })
  createdByUserId: string | null;

  /** Shop-only notes about the sale; never shown to the buyer. */
  @Column({ type: 'text', nullable: true })
  internalNotes: string | null;

  @OneToMany(() => OrderItem, (item) => item.order, { cascade: true })
  items: OrderItem[];

  @OneToMany(() => OrderPaymentDetail, (paymentDetail) => paymentDetail.order, {
    cascade: true,
  })
  paymentDetails: OrderPaymentDetail[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
