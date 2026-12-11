import { Order, OrderStatus } from '@app/payments/entities/order.entity';

export interface OrderEmailContent {
  subject: string;
  text: string;
}

const WHATSAPP_PHONE = process.env.WHATSAPP_PHONE ?? '5491124097141';
const WHATSAPP = `https://wa.me/${WHATSAPP_PHONE}`;

/**
 * wa.me link for the buyer's phone, so the shop can open the chat with one
 * tap from the internal email. Argentine mobiles need the 9 after the country
 * code (11 4455-6677 → 5491144556677); numbers already saved with it are
 * respected.
 */
function buyerWhatsAppLink(raw: string | null, shortId: string): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length < 8) return null;

  const international = digits.startsWith('549')
    ? digits
    : digits.startsWith('54')
      ? `549${digits.slice(2)}`
      : `549${digits}`;

  const text = `Hola! Te escribo por tu pedido ${shortId} de Casa Wiki.`;
  return `https://wa.me/${international}?text=${encodeURIComponent(text)}`;
}

/**
 * Public storefront URL for links inside the emails. Configurable via
 * FRONTEND_URL (set it in prod, e.g. https://casawiki.tienda); falls back to
 * the production domain so a missing env doesn't produce broken links.
 */
const FRONTEND_URL = (
  process.env.FRONTEND_URL ?? 'https://casawiki.tienda'
).replace(/\/$/, '');
const ORDERS_URL = `${FRONTEND_URL}/cuenta`;
const ARREPENTIMIENTO_URL = `${FRONTEND_URL}/arrepentimiento`;

/**
 * Plain-text customer emails per order status, in the store's voice
 * (Spanish, voseo). Plain text on purpose: better deliverability from a
 * plain SMTP sender and nothing to maintain. Statuses without an entry
 * (e.g. processing_payment) don't notify.
 */
export function orderEmailFor(
  status: OrderStatus,
  orderId: string,
  amounts?: { depositAmount?: number | null; balanceAmount?: number | null },
): OrderEmailContent | null {
  const shortId = orderId.slice(0, 8).toUpperCase();
  const money = (value: number | string) =>
    '$ ' + Math.round(Number(value)).toLocaleString('es-AR');
  const depositLine =
    amounts?.depositAmount && Number(amounts.depositAmount) > 0
      ? `\nSeña (50%): ${money(amounts.depositAmount)}` +
        (amounts.balanceAmount
          ? `\nSaldo al entregar: ${money(amounts.balanceAmount)}`
          : '')
      : '';
  switch (status) {
    case OrderStatus.PENDING_TRANSFER:
      return {
        subject: `Pedido ${shortId} recibido — coordinamos el pago — Casa Wiki`,
        text:
          `¡Gracias por tu compra!\n\n` +
          `Registramos tu pedido ${shortId}. Elegiste pagar en efectivo o por ` +
          `transferencia, así que te vamos a escribir por WhatsApp para pasarte ` +
          `los datos y coordinar el pago y la entrega.\n\n` +
          `Para reservar la pieza pedimos una seña del 50% por transferencia; ` +
          `el saldo se abona al recibir o retirar el mueble.\n` +
          `${depositLine}\n\n` +
          `Podés seguir el estado en ${ORDERS_URL}\n\n` +
          `O escribinos vos: ${WHATSAPP}\n\n— Casa Wiki`,
      };
    case OrderStatus.PAID_PREPARING:
      return {
        subject: `¡Pago confirmado! Pedido ${shortId} — Casa Wiki`,
        text:
          `¡Gracias por tu compra!\n\n` +
          `Recibimos el pago de tu pedido ${shortId} y ya estamos preparando ` +
          `todo para la fabricación. Como nuestros muebles se hacen a pedido, ` +
          `en breve te escribimos por WhatsApp para coordinar detalles y plazos.\n` +
          `${depositLine}\n\n` +
          `Podés seguir el estado en ${ORDERS_URL}\n\n` +
          `Cualquier duda: ${WHATSAPP}\n\n— Casa Wiki`,
      };
    case OrderStatus.PAID_READY_TO_SHIP:
      return {
        subject: `Tu pedido ${shortId} está listo para enviar — Casa Wiki`,
        text:
          `¡Buenas noticias!\n\n` +
          `Tu pedido ${shortId} ya está terminado y listo para despachar. ` +
          `Te contactamos por WhatsApp para coordinar la entrega.\n\n` +
          `Estado: ${ORDERS_URL}\n\nCualquier duda: ${WHATSAPP}\n\n— Casa Wiki`,
      };
    case OrderStatus.PAID_SHIPPED:
      return {
        subject: `Tu pedido ${shortId} está en camino 🚚 — Casa Wiki`,
        text:
          `¡Tu pedido ${shortId} ya salió!\n\n` +
          `Está en camino a la dirección coordinada. Cualquier detalle de la ` +
          `entrega lo resolvemos por WhatsApp.\n\n` +
          `Estado: ${ORDERS_URL}\n\nCualquier duda: ${WHATSAPP}\n\n— Casa Wiki`,
      };
    case OrderStatus.PAID_DELIVERED:
      return {
        subject: `Pedido ${shortId} entregado — ¡que lo disfrutes! — Casa Wiki`,
        text:
          `Tu pedido ${shortId} fue entregado.\n\n` +
          `Esperamos que lo disfrutes muchos años. Si querés, dejanos una ` +
          `reseña desde ${ORDERS_URL} — nos ayuda un montón.\n\n` +
          `Recordá que tenés 10 días para arrepentirte de la compra sin costo ` +
          `(${ARREPENTIMIENTO_URL}) y 6 meses de garantía ` +
          `legal por defectos de fabricación.\n\n— Casa Wiki`,
      };
    case OrderStatus.REFUNDED:
      return {
        subject: `Reintegro del pedido ${shortId} en proceso — Casa Wiki`,
        text:
          `Procesamos el reintegro de tu pedido ${shortId} al mismo medio de ` +
          `pago. La acreditación depende de tu banco o tarjeta.\n\n` +
          `Cualquier duda: ${WHATSAPP}\n\n— Casa Wiki`,
      };
    default:
      return null;
  }
}

/**
 * WhatsApp message templates per status — used by the admin flow
 * (scripts/transition-order.ts prints a ready-to-send wa.me link).
 */
export function orderWhatsAppFor(
  status: OrderStatus,
  orderId: string,
  customerName?: string | null,
): string | null {
  const shortId = orderId.slice(0, 8).toUpperCase();
  const hola = customerName ? `Hola ${customerName.split(' ')[0]}!` : 'Hola!';
  switch (status) {
    case OrderStatus.PAID_PREPARING:
      return `${hola} Recibimos el pago de tu pedido ${shortId}. Ya arrancamos con la fabricación — te escribo por acá para coordinar detalles y plazos. ¡Gracias por tu compra!`;
    case OrderStatus.PAID_READY_TO_SHIP:
      return `${hola} Tu pedido ${shortId} de Casa Wiki ya está terminado y listo para despachar 🎉 ¿Coordinamos la entrega?`;
    case OrderStatus.PAID_SHIPPED:
      return `${hola} Tu pedido ${shortId} de Casa Wiki ya está en camino 🚚 Cualquier cosa sobre la entrega me avisás por acá.`;
    case OrderStatus.PAID_DELIVERED:
      return `${hola} ¡Pedido ${shortId} entregado! Esperamos que lo disfrutes 🙌 Si tenés un minuto, una reseña en la tienda nos ayuda muchísimo: ${ORDERS_URL}`;
    default:
      return null;
  }
}

/** Events that get an internal notification to the shop. */
export type ShopOrderEvent =
  | 'new_order'
  | 'payment_approved'
  | 'payment_rejected';

/** Address of the shop (overridable so a staging deploy doesn't spam it). */
export function shopNotificationEmail(): string {
  return process.env.SHOP_NOTIFICATION_EMAIL || 'casawiki.tienda@gmail.com';
}

const EVENT_TITLES: Record<ShopOrderEvent, string> = {
  new_order: 'Pedido nuevo',
  payment_approved: 'Pago acreditado',
  payment_rejected: 'Pago rechazado',
};

const money = (value: number | string) =>
  '$ ' + Math.round(Number(value)).toLocaleString('es-AR');

/**
 * Internal email to the shop: every event that needs action (new order,
 * approved payment, rejected payment) with the full detail in the body so it
 * can be read on a phone without opening the site.
 */
export function shopOrderEmailFor(
  order: Order,
  event: ShopOrderEvent,
): OrderEmailContent {
  const shortId = order.id.slice(0, 8).toUpperCase();
  const buyerWhatsApp = buyerWhatsAppLink(order.customerPhone ?? null, shortId);
  const items = (order.items || [])
    .map(
      (item) =>
        `• ${item.quantity} × ${item.title} — ${money(
          Number(item.unitPrice) * item.quantity,
        )}`,
    )
    .join('\n');

  const deliveryLines: string[] = [];
  if (order.deliveryMethod !== 'pickup') {
    if (order.deliveryAddress) {
      const street = [
        [order.deliveryAddress, order.deliveryNumber].filter(Boolean).join(' '),
        order.deliveryFloor ? `Piso ${order.deliveryFloor}` : '',
        order.deliveryApartment ? `Depto ${order.deliveryApartment}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      deliveryLines.push(street);
    }
    const locality = [
      order.deliveryCity,
      order.deliveryState,
      order.deliveryPostalCode,
    ]
      .filter(Boolean)
      .join(' · ');
    if (locality) deliveryLines.push(locality);
    if (order.deliveryNotes) {
      deliveryLines.push(`Referencias: ${order.deliveryNotes}`);
    }
  }
  const delivery =
    order.deliveryMethod === 'pickup'
      ? 'Retiro a coordinar con Casa Wiki'
      : `Envío a domicilio${deliveryLines.length ? `:\n${deliveryLines.join('\n')}` : ''}`;

  const depositLine =
    order.depositAmount && Number(order.depositAmount) > 0
      ? `\nSeña (50%): ${money(order.depositAmount)}` +
        `\nSaldo ${
          order.deliveryMethod === 'pickup' ? 'al retirar' : 'al entregar'
        }: ${money(
          order.balanceAmount ?? Number(order.totalAmount) - Number(order.depositAmount),
        )}`
      : '';

  const action = {
    new_order:
      order.depositAmount
        ? 'Escribile por WhatsApp para pasarle los datos de la transferencia de la seña (48 hs para acreditarla) y coordiná el saldo con la entrega.'
        : 'Escribile por WhatsApp para coordinar el pago y la entrega.',
    payment_approved:
      'El pago quedó acreditado: el pedido entra en fabricación. Confirmale por WhatsApp.',
    payment_rejected:
      'El pago no se acreditó y el pedido quedó cancelado. Si el cliente insiste, que vuelva a intentar.',
  }[event];

  return {
    subject: `[${EVENT_TITLES[event]}] Pedido ${shortId} — Casa Wiki`,
    text:
      `${EVENT_TITLES[event]} en la tienda.\n\n` +
      `Pedido: ${shortId}\n` +
      `Estado: ${order.status}\n` +
      `Fecha: ${new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}\n\n` +
      `CLIENTE\n` +
      `Nombre: ${order.customerName ?? '—'}\n` +
      `Email: ${order.customerEmail ?? '—'}\n` +
      `Teléfono: ${order.customerPhone ?? '—'}\n` +
      (buyerWhatsApp ? `WhatsApp: ${buyerWhatsApp}\n` : '') +
      `DNI: ${order.customerDni ?? '—'}\n\n` +
      `ENTREGA\n${delivery}\n\n` +
      `PRODUCTOS\n${items || '—'}\n\n` +
      `Total: ${money(order.totalAmount)}${depositLine}\n\n` +
      `QUÉ HACER\n${action}\n\n` +
      `Pedidos: ${ORDERS_URL}\n\n— Aviso automático de la tienda`,
  };
}
