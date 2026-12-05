import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Structured shipping data. The order snapshots every delivery field so the
 * shop can ship without guessing, and the user row keeps the same fields so
 * the checkout form autocompletes on the next purchase.
 *
 * `floor`, `apartment` and `deliveryNotes` are new on both sides; the rest of
 * the user columns (address, city, state, zipCode, dni, phoneNumber) already
 * exist.
 */
export class AddCheckoutAddressFields1781100000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "floor" varchar(50)`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "apartment" varchar(50)`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "deliveryNotes" varchar(500)`,
    );

    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "customerName" varchar(200)`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "deliveryFloor" varchar(50)`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "deliveryApartment" varchar(50)`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "deliveryCity" varchar(100)`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "deliveryState" varchar(100)`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "deliveryPostalCode" varchar(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "deliveryNotes" varchar(500)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const column of [
      'customerName',
      'deliveryFloor',
      'deliveryApartment',
      'deliveryCity',
      'deliveryState',
      'deliveryPostalCode',
      'deliveryNotes',
    ]) {
      await queryRunner.query(
        `ALTER TABLE "orders" DROP COLUMN IF EXISTS "${column}"`,
      );
    }
    for (const column of ['floor', 'apartment', 'deliveryNotes']) {
      await queryRunner.query(
        `ALTER TABLE "users" DROP COLUMN IF EXISTS "${column}"`,
      );
    }
  }
}
