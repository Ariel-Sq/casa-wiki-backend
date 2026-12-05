import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Split the street from the house number. "Av. Siempre Viva 742" in a single
 * field is easy to mistype and hard to normalise for shipping; keeping the
 * number apart makes the address unambiguous on the order, the profile and
 * the admin panel.
 *
 * Existing rows keep their combined text in `address` / `deliveryAddress`;
 * `addressNumber` / `deliveryNumber` start empty.
 */
export class AddAddressNumber1781200000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "addressNumber" varchar(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "deliveryNumber" varchar(20)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "orders" DROP COLUMN IF EXISTS "deliveryNumber"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "addressNumber"`,
    );
  }
}
