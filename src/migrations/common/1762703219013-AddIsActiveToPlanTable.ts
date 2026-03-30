import type { MigrationContext, ReversibleMigration } from '../migration-types';

export class AddIsActiveToPlanTable1762703219013 implements ReversibleMigration {
	name = 'AddIsActiveToPlanTable1762703219013';

	async up({ schemaBuilder: { addColumns, column } }: MigrationContext) {
		await addColumns('plan', [column('isActive').bool.notNull.default(true)]);
	}

	async down({ schemaBuilder: { dropColumns } }: MigrationContext) {
		await dropColumns('plan', ['isActive']);
	}
}