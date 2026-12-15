import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { OrderService } from './services/order.service';
import { Order } from './entities/order.entity';
import { UserInfo } from '@app/auth/decorators/user-info.decorator';
import { rewriteCartItemImageUrls } from '@app/utils/image-url';
import { verifyReceiptToken } from '@app/utils/receipt-token';

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(private readonly orderService: OrderService) {}

  @Get()
  @ApiOperation({
    summary: 'List the current shopper orders',
    description:
      'Returns orders scoped to the authenticated user (Bearer token) when present, otherwise to the anonymous sessionId cookie. Empty array when neither is available.',
  })
  @ApiResponse({ status: 200, type: [Order] })
  async findMine(@UserInfo() userInfo: any): Promise<Order[]> {
    const orders = await this.orderService.findForCustomer(
      userInfo.userId,
      userInfo.sessionId,
    );
    // Reuse the cart helper — same productVariation.images shape applies.
    orders.forEach((order) => rewriteCartItemImageUrls(order.items as any));
    return orders;
  }

  @Get('receipt/:id')
  @ApiOperation({
    summary: 'Get an order for the shared receipt link',
    description:
      'Returns the order data used by the printable receipt. Access is granted ' +
      'by the signed token the admin panel attaches (`?token=`), so the buyer ' +
      'can open the link without signing in. Invalid or missing token → 404.',
  })
  @ApiResponse({ status: 200, type: Order })
  async findForReceipt(
    @Param('id') id: string,
    @Query('token') token?: string,
  ): Promise<Order> {
    if (!token || !verifyReceiptToken(id, token)) {
      throw new NotFoundException('Order not found');
    }
    const order = await this.orderService.findForReceiptById(id);
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    return order;
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get one of the current shopper orders',
    description:
      'Returns a single order owned by the authenticated user / session, any ' +
      'status (including processing_payment) — used by the checkout success ' +
      'page to show the real state.',
  })
  @ApiResponse({ status: 200, type: Order })
  async findOne(
    @Param('id') id: string,
    @UserInfo() userInfo: any,
  ): Promise<Order> {
    const order = await this.orderService.findForCustomerById(
      id,
      userInfo.userId,
      userInfo.sessionId,
    );
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    rewriteCartItemImageUrls(order.items as any);
    return order;
  }
}
