import type { MigrationContext, ReversibleMigration } from '../migration-types';

export class CreatePlanTable1762701298000 implements ReversibleMigration {
	name = 'CreatePlanTable1762701298000';

	async up({ schemaBuilder: { createTable, column } }: MigrationContext) {
		await createTable('plan')
			.withColumns(
				column('id').int.primary.autoGenerate.notNull,
				column('name').varchar(255).notNull,
				column('credit').double.notNull.default(100),
				column('cycle').int.notNull.default(30), // days
				column('description').varchar(1000),
			)
			.withTimestamps;
	}

	async down({ schemaBuilder: { dropTable } }: MigrationContext) {
		await dropTable('plan');
	}
}