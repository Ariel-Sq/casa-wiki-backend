import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Manual orders created from the admin panel (phone/WhatsApp sales).
 *
 * - `source` tells the storefront orders apart from the ones an admin types
 *   in by hand (the transfer sweep must ignore the latter).
 * - `createdByUserId` keeps the audit trail of who created the sale.
 * - `internalNotes` is shop-only: it is never rendered on the buyer receipt.
 * - Custom (off-catalogue) lines have no product variation, so the FK column
 *   on order_items has to accept NULL.
 */
export class AddManualOrderFields1781300000000 implements MigrationInterface {
  name = 'AddManualOrderFields1781300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN "source" varchar NOT NULL DEFAULT 'store'`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN "createdByUserId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN "internalNotes" text`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_items" ALTER COLUMN "productVariationId" DROP NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reverting would leave custom lines without a variation, which the old
    // NOT NULL constraint cannot represent.
    await queryRunner.query(
      `DELETE FROM "order_items" WHERE "productVariationId" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_items" ALTER COLUMN "productVariationId" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "internalNotes"`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN "createdByUserId"`,
    );
    await queryRunner.query(`ALTER TABLE "orders" DROP COLUMN "source"`);
  }
}
