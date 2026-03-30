import type { MigrationContext, ReversibleMigration } from '../migration-types';

export class AddIsActiveToCreditTable1762703219013 implements ReversibleMigration {
	async up({ schemaBuilder: { addColumns, column } }: MigrationContext) {
		await addColumns('credit', [column('isActive').bool.notNull.default(true)]);
	}

	async down({ schemaBuilder: { dropColumns } }: MigrationContext) {
		await dropColumns('credit', ['isActive']);
	}
}
